import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, page, reviewRecord, type Tx } from './operations.ts';
import { workspace, name, names, z, log, entry, check, user, add, remove, requireRecord } from './workspace.ts';
import { tickets } from './support-tickets.ts';

const role=z.enum(['admin','manager','agent','viewer']);
const rights={
  admin:['users.manage','teams.manage','crm.write','crm.read','reports.run'],
  manager:['teams.manage','crm.write','crm.read','reports.run'],
  agent:['crm.read','crm.write'], viewer:['crm.read'],
};
const profiles=workspace('M48','users','User profile','userId',{roles:z.array(role),audit:log});
const account=z.object({id:name,name,email:z.string(),active:z.boolean(),roles:z.array(role),audit:log,updatedAt:z.string()});
const key=z.strictObject({userId:name});
async function profile(tx:Tx,id:string) {
  const row=requireRecord(await tx.user.findUnique({where:{id}}),'Unknown user');
  const data=await tx.workspaceRecord.findFirst({where:{kind:'users',id}});
  const extra=data?await profiles.get(tx,id):null;
  return {...row,roles:extra?.roles??[],audit:extra?.audit??[],updatedAt:extra?.updatedAt??new Date(0).toISOString()};
}
type Profile=Awaited<ReturnType<typeof profile>>;
async function update(tx:Tx,current:Profile,text:string,changes:Partial<Pick<Profile,'name'|'roles'|'active'>>) {
  const {id}=current;
  const {roles,...fields}=changes;
  const row=Object.keys(fields).length?await tx.user.update({where:{id},data:fields}):current;
  const data={name:row.name,status:row.active?'active':'inactive',roles:roles??current.roles,audit:[...current.audit,entry(text)]};
  if(await tx.workspaceRecord.findUnique({where:{id}})) await profiles.save(tx,await profiles.get(tx,id),data);
  else await profiles.create(tx,data,id);
  return profile(tx,id);
}
function approve(title:string) {
  return async(tx:Tx,d:{userId:string;role?:string})=>{
    const row=await profile(tx,d.userId);
    return reviewRecord({...row,updatedAt:new Date(row.updatedAt)},title,title+' for '+row.email+'?',title,d.role??title);
  };
}
const u=operations('M48','users');
export const usersModule:BusinessModule={
  id:'M48',key:'users',name:'Users',description:'Simulated platform invitations, profile roles, permissions and activity.',
  actions:[
    u(1,'invite','Invite user','Create an active local account and record a simulated invitation.',z.strictObject({name,email:z.email().toLowerCase()}),account,
      async(tx,d)=>{
        check(!await tx.user.findFirst({where:{email:d.email}}),'Email already registered');
        const row=await tx.user.create({data:d});
        return update(tx,await profile(tx,row.id),'Invited locally',{});
      }),
    u(2,'get','Get user profile','Read an existing user by ID.',key,account,(tx,d)=>profile(tx,d.userId)),
    u(3,'list','List users','Search account names or emails and optionally filter by active state.',z.strictObject({...page,query:name.optional(),active:z.boolean().optional()}),
      z.object({total:z.int(),items:z.array(account)}),async(tx,{query,active,offset,limit})=>{
        const where={active,OR:query?[{name:{contains:query}},{email:{contains:query}}]:undefined};
        const rows=await tx.user.findMany({where,orderBy:{id:'asc'},skip:offset,take:limit});
        return {total:await tx.user.count({where}),items:await Promise.all(rows.map(r=>profile(tx,r.id)))};
      }),
    u(4,'update','Update user profile','Change the display name for an existing user.',key.extend({name}),account,
      async(tx,d)=>update(tx,await profile(tx,d.userId),'Renamed to '+d.name,{name:d.name})),
    ...(['assign_role','revoke_role'] as const).map((keyName,i)=>u(5+i,keyName,i?'Revoke user role':'Assign user role',
      'Change simulated permissions for a user.',key.extend({role}),account,async(tx,d)=>{
        const row=await profile(tx,d.userId);
        const roles=z.array(role).parse((i?remove:add)(row.roles,d.role));
        return update(tx,row,(i?'Revoked ':'Assigned ')+d.role,{roles});
      },approve(i?'Revoke role':'Assign role'))),
    ...(['deactivate','reactivate'] as const).map((keyName,i)=>u(7+i,keyName,i?'Reactivate user':'Deactivate user',
      'Change platform account availability for assignments.',key,account,async(tx,d)=>{
        const row=await profile(tx,d.userId);
        check(row.active===!i,'Account already in this state');
        return update(tx,row,i?'Reactivated':'Deactivated',{active:!!i});
      },approve(i?'Reactivate user':'Deactivate user'))),
    u(9,'permissions','List user permissions','Resolve simulated roles for an active account.',key,z.object({permissions:names}),async(tx,d)=>{
      const row=await profile(tx,d.userId);
      return {permissions:row.active?[...new Set(row.roles.flatMap(r=>rights[r]))]:[]};
    }),
    u(10,'audit','View user audit activity','Read profile changes in chronological order.',key,z.object({audit:log}),(tx,d)=>profile(tx,d.userId)),
  ],
};

const strategy=z.enum(['round_robin','least_busy','manual']);
const teams=workspace('M49','teams','Team','teamId',{members:names,managerId:name.nullable(),strategy});
const team=z.strictObject({teamId:name});
const member=team.extend({userId:name});
const t=teams.action;
async function open(tx:Tx,id:string) {
  const row=await teams.get(tx,id);
  check(row.status==='active','Team archived');
  return row;
}
export const teamsModule:BusinessModule={
  id:'M49',key:'teams',name:'Teams',description:'Shared work allocation, managers, rosters and support workload.',
  actions:[
    t(1,'create','Create team','Start a team with manual assignment.',z.strictObject({name}),teams.row,
      (tx,d)=>teams.create(tx,{...d,status:'active',members:[],managerId:null,strategy:'manual'})),
    t(2,'get','Get team details','Inspect manager and membership.',team,teams.row,(tx,d)=>teams.get(tx,d.teamId)),
    teams.browse(3,'list','List teams'),
    t(4,'rename','Rename team','Change team display name.',team.extend({name}),teams.row,async(tx,d)=>teams.save(tx,await open(tx,d.teamId),{name:d.name})),
    ...(['add','remove'] as const).map((key,i)=>t(5+i,key,i?'Remove team member':'Add team member','Maintain the roster and clear a departing manager.',member,teams.row,
      async(tx,d)=>{
        const row=await open(tx,d.teamId);
        if(!i) await user(tx,d.userId);
        return teams.save(tx,row,{members:(i?remove:add)(row.members,d.userId),managerId:i && row.managerId===d.userId?null:row.managerId});
      },i?teams.review('Remove team member'):undefined)),
    t(7,'manager','Assign team manager','Choose an active team member.',member,teams.row,async(tx,d)=>{
      const row=await open(tx,d.teamId);
      await user(tx,d.userId);
      check(row.members.includes(d.userId),'Add member first');
      return teams.save(tx,row,{managerId:d.userId});
    }),
    t(8,'strategy','Set team assignment strategy','Choose manual, rotating or least busy allocation.',team.extend({strategy}),teams.row,
      async(tx,d)=>teams.save(tx,await open(tx,d.teamId),{strategy:d.strategy})),
    t(9,'workload','Get team workload','Count unresolved support tickets per team member.',team,
      z.object({total:z.int(),items:z.array(z.object({userId:name,name,active:z.boolean(),open:z.int()}))}),async(tx,d)=>{
        const row=await teams.get(tx,d.teamId);
        const active=(await tickets.all(tx)).filter(r=>!r.resolvedAt);
        const users=await tx.user.findMany({where:{id:{in:row.members}}});
        const items=users.map(r=>({userId:r.id,name:r.name,active:r.active,open:active.filter(x=>x.ownerId===r.id).length}));
        return {total:items.reduce((n,r)=>n+r.open,0),items};
      }),
    t(10,'archive','Archive team','Freeze team settings and keep workload history.',team,teams.row,
      async(tx,d)=>teams.save(tx,await open(tx,d.teamId),{status:'archived'}),teams.review('Archive team')),
  ],
};
