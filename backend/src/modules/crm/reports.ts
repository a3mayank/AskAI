import type { BusinessModule } from '../../registry/action-registry.ts';
import type { PrismaClient } from '../../database/generated/client.ts';
import type { Tx } from './operations.ts';
import { workspace, name, z, check, instant, stamp } from './workspace.ts';

const metric=z.enum(['contacts','orders','support_tickets','enrollments','reviews']);
const period=z.object({start:z.string(),end:z.string()});
const windowInput=z.strictObject({start:instant,end:instant});
const grouping=z.enum(['day','month','status','none']);
const filters=z.object({status:name.optional(),contactId:name.optional()});
const result=z.object({total:z.int(),groups:z.array(z.object({key:name,count:z.int()}))});
const reports=workspace('M50','reports','Saved report','reportId',{
  metric,filters,range:period.nullable(),grouping,
  schedule:z.object({recipient:z.email(),frequency:z.enum(['once','daily','weekly']),nextAt:z.string()}).nullable(),
  lastDelivery:z.object({recipient:z.email(),at:z.string(),result}).nullable(),
});
type Report=z.output<typeof reports.row>;
type Period=z.output<typeof period>;
function valid(range:Period) {
  check(range.start<range.end,'Use a positive date range. End is exclusive.');
  return range;
}
async function execute(tx:Tx,r:Report,range=r.range){
  const records:{status:string;at:string;contactId:string|null}[]=[];
  if(r.metric==='contacts'){
    for(const row of await tx.contact.findMany({select:{id:true,createdAt:true,archivedAt:true}}))
      records.push({status:row.archivedAt?'archived':'active',at:row.createdAt.toISOString(),contactId:row.id});
  } else if(r.metric==='orders'){
    for(const row of await tx.salesOrder.findMany({where:{submittedAt:{not:null}},select:{submittedAt:true,contactId:true,status:true}}))
      records.push({status:row.status,at:row.submittedAt!.toISOString(),contactId:row.contactId});
  } else {
    for(const row of await tx.workspaceRecord.findMany({where:{kind:r.metric}})){
      const data=row.data as {contactId?:string;rating?:number};
      if(r.metric==='reviews' && !data.rating) continue;
      records.push({status:row.status,at:row.createdAt.toISOString(),contactId:data.contactId??null});
    }
  }
  const counts=new Map<string,number>();
  let total=0;
  for(const row of records){
    if(range && (row.at<range.start || row.at>=range.end)) continue;
    if(r.filters.status && row.status!==r.filters.status) continue;
    if(r.filters.contactId && row.contactId!==r.filters.contactId) continue;
    const key=r.grouping==='none'?'all':r.grouping==='status'?row.status:row.at.slice(0,r.grouping==='day'?10:7);
    counts.set(key,(counts.get(key)??0)+1);
    total++;
  }
  return {total,groups:[...counts].sort(([a],[b])=>a.localeCompare(b)).map(([key,count])=>({key,count}))};
}
// Coalesce missed deliveries into one local snapshot on the next worker tick.
async function deliver(tx:Tx,id:string) {
  const row=await reports.get(tx,id);
  const schedule=row.schedule;
  const at=stamp();
  if(!schedule || schedule.nextAt>at) return row;
  const interval=(schedule.frequency==='daily'?1:7)*86400000;
  const start=Date.parse(schedule.nextAt);
  const nextAt=new Date(start+(1+Math.floor((Date.parse(at)-start)/interval))*interval).toISOString();
  return reports.save(tx,row,{lastDelivery:{at,recipient:schedule.recipient,result:await execute(tx,row)},
    schedule:schedule.frequency==='once'?null:{...schedule,nextAt}});
}
const key=z.strictObject({reportId:name});
const a=reports.action;
export const reportsModule:BusinessModule={
  id:'M50',key:'reports',name:'Reports',description:'Saved count queries, period comparisons, CSV exports and simulated delivery.',
  actions:[
    a(1,'create','Create saved report','Count contacts, submitted orders, support tickets, enrollments or submitted reviews.',z.strictObject({name,metric}),reports.row,
      (tx,d)=>reports.create(tx,{...d,status:'saved',filters:{},range:null,grouping:'none',schedule:null,lastDelivery:null})),
    a(2,'get','Get report definition','Read saved settings and the latest local delivery.',key,reports.row,(tx,d)=>reports.get(tx,d.reportId)),
    reports.browse(3,'list','List saved reports'),
    a(4,'filters','Update report filters','Replace status and contact filters. An empty object clears filters.',key.extend({filters:filters.strict()}),reports.row,
      async(tx,d)=>reports.save(tx,await reports.get(tx,d.reportId),{filters:d.filters})),
    a(5,'range','Set report date range','Choose an inclusive start and exclusive end in UTC or null for all time.',key.extend({range:windowInput.nullable()}),reports.row,
      async(tx,d)=>reports.save(tx,await reports.get(tx,d.reportId),{range:d.range && valid(d.range)})),
    a(6,'group','Set report grouping','Break down counts by day, month or status.',key.extend({grouping}),reports.row,
      async(tx,d)=>reports.save(tx,await reports.get(tx,d.reportId),{grouping:d.grouping})),
    a(7,'run','Run report','Calculate counts over the saved scope.',key,result,async(tx,d)=>execute(tx,await reports.get(tx,d.reportId))),
    a(8,'compare','Compare report periods','Compare two date windows using the same filters.',key.extend({current:windowInput,previous:windowInput}),
      z.object({current:result,previous:result,delta:z.int()}),async(tx,d)=>{
        const row=await reports.get(tx,d.reportId);
        const current=await execute(tx,row,valid(d.current));
        const previous=await execute(tx,row,valid(d.previous));
        return {current,previous,delta:current.total-previous.total};
      }),
    a(9,'export','Export report results','Return grouped results as CSV text.',key,z.object({csv:z.string()}),async(tx,d)=>{
      const data=await execute(tx,await reports.get(tx,d.reportId));
      return {csv:['group,count',...data.groups.map(x=>x.key+','+x.count)].join('\r\n')};
    }),
    a(10,'schedule','Schedule report delivery','Store a local simulated delivery, processed by the local worker. Null disables it.',
      key.extend({schedule:z.strictObject({recipient:z.email(),frequency:z.enum(['once','daily','weekly']),nextAt:instant}).nullable()}),reports.row,async(tx,d)=>reports.save(tx,await reports.get(tx,d.reportId),{schedule:d.schedule}),
      reports.review('Schedule simulated delivery')),
  ],
};

export async function processReports(db:PrismaClient) {
  const rows=await db.workspaceRecord.findMany({where:{kind:'reports'},select:{id:true,data:true}});
  const now=stamp();
  for(const row of rows) {
    const {schedule}=row.data as Pick<Report,'schedule'>;
    if(schedule && schedule.nextAt<=now) await db.$transaction(tx=>deliver(tx,row.id));
  }
}
