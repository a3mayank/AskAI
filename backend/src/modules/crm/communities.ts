import type { BusinessModule } from '../../registry/action-registry.ts';
import type { Tx } from './operations.ts';
import { workspace, name, body, names, z, check, contact, stamp, instant, add, remove, requireRecord } from './workspace.ts';
import { courses } from './learning.ts';

const post = z.object({ id:name, channelId:name, contactId:name, text:body, pinned:z.boolean(),
  replies:z.array(z.object({contactId:name,text:body,at:z.string()})) });
const groups=workspace('M43','communities','Community','communityId',{
  guidelines:body, channels:z.array(z.object({id:name,name})), members:names, posts:z.array(post),
});
const key=z.strictObject({communityId:name});
const member=key.extend({contactId:name});
const thread=key.extend({postId:name});
const g=groups.action;
export const communitiesModule: BusinessModule = {
  id:'M43', key:'communities',name:'Communities',description:'Discussion channels, members, threaded posts and moderation.',
  actions:[
    g(1,'create','Create community','Open a discussion space.',z.strictObject({name,guidelines:body}),groups.row,
      (tx,d)=>groups.create(tx,{...d,status:'open',members:[],channels:[],posts:[]})),
    g(2,'get','Get community details','Inspect discussions and member IDs.',z.union([key,groups.searchInput]),z.union([groups.row,groups.searchOutput]),
      (tx,d)=>'communityId' in d?groups.get(tx,d.communityId):groups.search(tx,d)),
    g(3,'guidelines','Update community guidelines','Replace participation rules.',key.extend({guidelines:body}),groups.row,
      async(tx,d)=>groups.save(tx,await groups.get(tx,d.communityId),{guidelines:d.guidelines})),
    g(4,'channel','Create discussion channel','Add a named discussion area.',key.extend({name}),groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        check(!r.channels.some(c=>c.name.toLowerCase()===d.name.toLowerCase()),'Channel already exists');
        return groups.save(tx,r,{channels:[...r.channels,{id:crypto.randomUUID(),name:d.name}]});
      }),
    ...(['join','leave'] as const).map((key,i)=>g(5+i,key,i?'Leave community':'Join community','Update the community roster.',member,groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        if(!i) await contact(tx,d.contactId);
        return groups.save(tx,r,{members:(i?remove:add)(r.members,d.contactId)});
      })),
    g(7,'post','Create community post','Start a discussion as a channel member.',member.extend({channelId:name,text:body}),groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        await contact(tx,d.contactId);
        check(r.members.includes(d.contactId) && r.channels.some(c=>c.id===d.channelId),'Member and channel required');
        return groups.save(tx,r,{posts:[...r.posts,{id:crypto.randomUUID(),channelId:d.channelId,contactId:d.contactId,text:d.text,pinned:false,replies:[]}]});
      }),
    g(8,'reply','Reply to community post','Append a reply by a current member.',member.extend({postId:name,text:body}),groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        await contact(tx,d.contactId);
        check(r.members.includes(d.contactId),'Join first');
        const target=requireRecord(r.posts.find(p=>p.id===d.postId)??null,'Missing post');
        target.replies.push({contactId:d.contactId,text:d.text,at:stamp()});
        return groups.save(tx,r,{posts:r.posts});
      }),
    g(9,'pin','Pin community post','Highlight a discussion or clear the pin.',thread.extend({pinned:z.boolean().default(true)}),groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        const target=requireRecord(r.posts.find(p=>p.id===d.postId)??null,'Missing post');
        target.pinned=d.pinned;
        return groups.save(tx,r,{posts:r.posts.sort((a,b)=>Number(b.pinned)-Number(a.pinned))});
      }),
    g(10,'remove','Remove reported post','Remove a reported discussion and replies after moderation.',thread.extend({reason:name}),groups.row,
      async(tx,d)=>{
        const r=await groups.get(tx,d.communityId);
        check(r.posts.some(p=>p.id===d.postId),'Missing post');
        return groups.save(tx,r,{posts:r.posts.filter(p=>p.id!==d.postId)});
      },groups.review('Remove reported post')),
  ],
};

const entitlement=z.object({kind:z.enum(['courses','communities']),id:name});
const plans=workspace('M44','memberships','Membership plan','planId',{
  description:body, entitlements:z.array(entitlement),
  grants:z.array(z.object({contactId:name,expiresAt:z.string().nullable(),revoked:z.boolean()})),
});
const plan=z.strictObject({planId:name});
const recipient=plan.extend({contactId:name});
const m=plans.action;
async function available(tx:Tx,item:z.output<typeof entitlement>){
  return item.kind==='courses'?(await courses.get(tx,item.id)).status==='published':!!await groups.get(tx,item.id);
}
export const membershipsModule:BusinessModule={
  id:'M44',key:'memberships',name:'Memberships',description:'Access plans for contacts across courses and communities.',
  actions:[
    m(1,'create','Create membership plan','Define a local access package.',z.strictObject({name,description:body}),plans.row,
      (tx,d)=>plans.create(tx,{...d,status:'active',entitlements:[],grants:[]})),
    m(2,'get','Get membership plan','Inspect grants and included resources.',plan,plans.row,(tx,d)=>plans.get(tx,d.planId)),
    plans.browse(3,'list','List membership plans'),
    m(4,'describe','Update plan description','Edit benefit details.',plan.extend({description:body}),plans.row,
      async(tx,d)=>plans.save(tx,await plans.get(tx,d.planId),{description:d.description})),
    ...(['add_entitlement','remove_entitlement'] as const).map((key,i)=>m(5+i,key,i?'Remove plan entitlement':'Add plan entitlement',
      'Change course or community access for plan members.',plan.extend({resource:entitlement}),plans.row,async(tx,d)=>{
        const r=await plans.get(tx,d.planId);
        const rest=r.entitlements.filter(x=>x.kind!==d.resource.kind || x.id!==d.resource.id);
        check(i?rest.length<r.entitlements.length:rest.length===r.entitlements.length,'Invalid entitlement change');
        if(!i) check(await available(tx,d.resource),'Resource unavailable');
        return plans.save(tx,r,{entitlements:i?rest:[...rest,d.resource]});
      },plans.review(i?'Remove entitlement':'Add entitlement'))),
    m(7,'grant','Grant membership to contact','Activate access to all plan resources.',recipient,plans.row,async(tx,d)=>{
      await contact(tx,d.contactId);
      const r=await plans.get(tx,d.planId);
      const prior=r.grants.find(x=>x.contactId===d.contactId);
      check(!prior || prior.revoked || !!prior.expiresAt && prior.expiresAt<=stamp(),'Already a member');
      return plans.save(tx,r,{grants:[...r.grants.filter(x=>x!==prior),{contactId:d.contactId,expiresAt:null,revoked:false}]});
    },plans.review('Grant membership')),
    m(8,'set_expiry','Set membership expiry','Set a contact-specific cutoff or clear with null.',recipient.extend({expiresAt:instant.nullable()}),plans.row,
      async(tx,d)=>{
        const r=await plans.get(tx,d.planId);
        const grant=requireRecord(r.grants.find(x=>x.contactId===d.contactId && !x.revoked)??null,'No membership');
        grant.expiresAt=d.expiresAt;
        return plans.save(tx,r,{grants:r.grants});
      }),
    m(9,'revoke','Revoke membership','Withdraw a contact’s access to this package.',recipient,plans.row,async(tx,d)=>{
      const r=await plans.get(tx,d.planId);
      const grant=requireRecord(r.grants.find(x=>x.contactId===d.contactId && !x.revoked)??null,'No membership');
      grant.revoked=true;
      return plans.save(tx,r,{grants:r.grants});
    },plans.review('Revoke membership')),
    m(10,'access','Check member access','Evaluate grant, expiration and optional resource availability.',recipient.extend({resource:entitlement.optional()}),
      z.object({allowed:z.boolean(),reason:name}),async(tx,d)=>{
        const r=await plans.get(tx,d.planId);
        const grant=r.grants.find(x=>x.contactId===d.contactId);
        if(!grant || grant.revoked) return {allowed:false,reason:'No active grant'};
        if(grant.expiresAt && grant.expiresAt<=stamp()) return {allowed:false,reason:'Expired'};
        if(!await tx.contact.findFirst({where:{id:d.contactId,archivedAt:null}})) return {allowed:false,reason:'Inactive contact'};
        const item=d.resource;
        if(item && (!r.entitlements.some(x=>x.id===item.id && x.kind===item.kind) || !await available(tx,item))) return {allowed:false,reason:'Resource unavailable'};
        return {allowed:true,reason:'Active membership'};
      }),
  ],
};
