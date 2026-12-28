import type { BusinessModule } from '../../registry/action-registry.ts';
import { workspace, name, body, names, check, z, contact, stamp } from './workspace.ts';

const rating=z.int().min(1).max(5);
const reviews=workspace('M45','reviews','Review request','requestId',{
  contactId:name, message:body, rating:rating.nullable(), comment:body.nullable(), response:body.nullable(), sentAt:z.string().nullable(),
});
const request=z.strictObject({requestId:name});
const review=z.strictObject({reviewId:name});
const a=reviews.action;
export const reviewsModule:BusinessModule={
  id:'M45',key:'reviews',name:'Reviews',description:'Simulated review requests, customer feedback and public responses.',
  actions:[
    a(1,'create','Create review request','Prepare a feedback invitation for a CRM contact.',z.strictObject({contactId:name,message:body}),reviews.row,
      async(tx,d)=>{
        const person=await contact(tx,d.contactId);
        return reviews.create(tx,{...d,name:person.firstName,status:'draft',rating:null,comment:null,response:null,sentAt:null});
      }),
    ...(['send','cancel'] as const).map((key,i)=>a(2+i,key,i?'Cancel unsent review request':'Send review request',
      'Transition a draft feedback request in the local simulator.',request,reviews.row,async(tx,d)=>{
        const row=await reviews.get(tx,d.requestId);
        check(row.status==='draft','Only drafts can be sent or cancelled');
        if(!i) await contact(tx,row.contactId);
        return reviews.save(tx,row,{status:i?'cancelled':'sent',sentAt:i?null:stamp()});
      },reviews.review(i?'Cancel request':'Send simulated request'))),
    reviews.browse(4,'requests','List review requests'),
    a(5,'record','Record simulated customer review','Record one star rating and comment per sent invitation. The request ID becomes the review ID.',
      request.extend({rating,comment:body}),reviews.row,async(tx,d)=>{
        const row=await reviews.get(tx,d.requestId);
        check(row.status==='sent','Sent request required');
        return reviews.save(tx,row,{status:'received',rating:d.rating,comment:d.comment});
      }),
    a(6,'search','Search reviews','Find received feedback by rating or comment.',z.strictObject({query:name.optional(),rating:rating.optional(),offset:z.int().min(0).default(0),limit:z.int().min(1).max(100).default(20)}),
      z.object({total:z.int(),items:z.array(reviews.row)}),async(tx,d)=>{
        const items=(await reviews.all(tx)).filter(r=>r.rating && (!d.rating || d.rating===r.rating) && (!d.query || (r.name+' '+r.comment).toLowerCase().includes(d.query.toLowerCase())));
        return {total:items.length,items:items.slice(d.offset,d.offset+d.limit)};
      }),
    a(7,'get','Get review details','Read a submitted customer rating.',review,reviews.row,async(tx,d)=>{
      const row=await reviews.get(tx,d.reviewId);
      check(!!row.rating,'Waiting for feedback');
      return row;
    }),
    a(8,'draft','Draft review response','Prepare a private reply before publishing.',review.extend({response:body}),reviews.row,async(tx,d)=>{
      const row=await reviews.get(tx,d.reviewId);
      check(!!row.rating && row.status!=='published','Choose an unanswered review');
      return reviews.save(tx,row,{response:d.response,status:'drafted'});
    }),
    a(9,'publish','Publish review response','Publish the prepared reply locally.',review,reviews.row,async(tx,d)=>{
      const row=await reviews.get(tx,d.reviewId);
      check(row.status==='drafted','Draft a response first');
      return reviews.save(tx,row,{status:'published'});
    },async(tx,d)=>reviews.review('Publish response')(tx,{requestId:d.reviewId})),
    a(10,'summary','Get review rating summary','Return star distribution and average across submitted reviews.',z.strictObject({}),
      z.object({total:z.int(),average:z.number().nullable(),counts:z.array(z.int())}),async tx=>{
        const values=(await reviews.all(tx)).flatMap(r=>r.rating?[r.rating]:[]);
        return {total:values.length,average:values.length?values.reduce((a,b)=>a+b,0)/values.length:null,
          counts:[1,2,3,4,5].map(n=>values.filter(x=>x===n).length)};
      }),
  ],
};

const phone=name.regex(/^\+?[0-9 ()-]{6,24}$/);
const clock=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const hours=z.array(z.object({day:z.int().min(1).max(7),open:clock,close:clock})).max(7);
const profile=z.object({name,address:body,phone,hours,categories:names});
const listings=workspace('M46','business_listings','Business listing','listingId',{
  ...profile.omit({name:true}).shape, published:profile.nullable(), syncedAt:z.string().nullable(),
});
const listing=z.strictObject({listingId:name});
const listingChanges={name:listing.extend({name}),address:listing.extend({address:body}),phone:listing.extend({phone}),hours:listing.extend({hours}),categories:listing.extend({categories:names})};
const b=listings.action;
export const businessListingsModule:BusinessModule={
  id:'M46',key:'business_listings',name:'Business Listings',description:'Business directory profiles and simulated publication snapshots.',
  actions:[
    b(1,'create','Create business listing','Prepare a local directory profile.',z.strictObject({name,address:body,phone}),listings.row,
      (tx,d)=>listings.create(tx,{...d,hours:[],categories:[],status:'draft',published:null,syncedAt:null})),
    b(2,'get','Get listing details','Read local and synced business profiles.',listing,listings.row,(tx,d)=>listings.get(tx,d.listingId)),
    listings.browse(3,'search','Search business listings'),
    ...(['name','address','phone','hours','categories'] as const).map((field,i)=>b(4+i,'set_'+field,
      ['Update listing name','Update listing address','Update listing phone','Set listing business hours','Set listing categories'][i]!,
      'Edit the directory draft. Hours use ISO weekdays 1–7 and local 24 hour time.',listingChanges[field],listings.row,
      async(tx,d)=>{
        const row=await listings.get(tx,d.listingId);
        const values=profile.parse({...row,...d});
        check(new Set(values.hours.map(x=>x.day)).size===values.hours.length && values.hours.every(x=>x.open<x.close),'Use one valid interval per weekday');
        return listings.save(tx,row,{...values,status:row.published?'pending':'draft'});
      })),
    b(9,'publish','Publish listing to simulated directory','Sync the current business profile locally.',listing,listings.row,
      async(tx,d)=>{
        const row=await listings.get(tx,d.listingId);
        check(row.categories.length>0,'Set categories first');
        return listings.save(tx,row,{published:profile.parse(row),syncedAt:stamp(),status:'synced'});
      },listings.review('Publish listing')),
    b(10,'status','Get listing sync status','Read last simulated sync and pending changes.',listing,z.object({status:name,syncedAt:z.string().nullable()}),
      (tx,d)=>listings.get(tx,d.listingId)),
  ],
};
