import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createActionRegistry } from '../../backend/src/registry/index.ts';
import type { Scenario } from './workflows.ts';

type Db = Parameters<Scenario['verify']>[0];
type Input = Record<string, unknown>;
type Step = { key: string; input: Input };
export type Prepared = {
  prompts: string[];
  steps: Step[];
  verify: (result: unknown) => Promise<void>;
};
type Spec = [module: string, request: string, data: Input, fact: string, question: string];
const registry = createActionRegistry();
const contactId = 'pilot-person';
const currency = 'USD';
const description = 'Independent study';
const slug = 'studio-tour';
const startsAt = '2035-06-04T10:00:00.000Z';
const specs: Spec[] = [
  ['companies','Add a company called Elm Works in ceramics.',{name:'Elm Works',industry:'ceramics'},'Elm Works','name'],
  ['leads','Capture a lead named Rae Lane with email rae@example.test.',{name:'Rae Lane',email:'rae@example.test'},'Rae Lane','name'],
  ['opportunities','Open a standalone opportunity named West expansion worth 4800.',{name:'West expansion',amount:4800},'West expansion','name'],
  ['pipelines','Set up a sales pipeline named District renewals.',{name:'District renewals'},'District renewals','name'],
  ['tasks','Put Check venue on my task list with high priority.',{title:'Check venue',priority:'high'},'Check venue','title'],
  ['notes','Save a standalone note saying exactly Bring refill packs.',{body:'Bring refill packs'},'Bring refill packs','body'],
  ['tags','I need a tag called Early adopter for future imports.',{name:'Early adopter'},'Early adopter','name'],
  ['smart_lists','Save a contact smart list named Lab leads for emails containing @lab.test.',{name:'Lab leads',recordType:'contact',rules:[{field:'email',operator:'contains',value:'@lab.test'}]},'Lab leads','name'],
  ['custom_fields','Give contact records a text custom field labelled Desk location.',{recordType:'contact',label:'Desk location',type:'text'},'Desk location','label'],
  ['conversations','Mark conversation {conversationId} unread.',{conversationId:'{conversationId}'},'unread','read status'],
  ['sms','Draft an SMS to contact {contactId} saying exactly Gate opens early. Do not send.',{contactId,body:'Gate opens early'},'Gate opens early','message body'],
  ['email','Draft an email to contact {contactId} with subject Room booking and body Bring supplies. Do not send.',{contactId,subject:'Room booking',body:'Bring supplies'},'Room booking','subject'],
  ['templates','Save an SMS template called Desk notice with body Welcome aboard.',{name:'Desk notice',channel:'sms',body:'Welcome aboard'},'Desk notice','name'],
  ['campaigns','Start a draft campaign called December outreach. Leave the audience empty.',{name:'December outreach'},'December outreach','name'],
  ['workflows','Prepare a draft workflow called Qualify referrals for contact {contactId}. Leave it inactive.',{name:'Qualify referrals',contactIds:[contactId]},'Qualify referrals','name'],
  ['triggers','Create a trigger named First task for task.created.',{name:'First task',eventType:'task.created'},'First task','name'],
  ['forms','Create a blank intake form named Volunteer signups.',{name:'Volunteer signups'},'Volunteer signups','name'],
  ['surveys','Set up an empty survey called Exit feedback.',{name:'Exit feedback'},'Exit feedback','name'],
  ['calendars','Create a calendar named Design calls in Asia/Kolkata.',{name:'Design calls',timezone:'Asia/Kolkata'},'Asia/Kolkata','time zone'],
  ['appointments','Book a 10:00 UTC appointment on {date} called Desk consult on calendar {calendarId} for contact {contactId}.',{calendarId:'{calendarId}',title:'Desk consult',startsAt:'{slot}',contactIds:[contactId]},'Desk consult','title'],
  ['availability','Replace calendar {calendarId} weekly availability with Mondays only, 09:00 to 17:00 local time.',{calendarId:'{calendarId}',weekly:[{weekday:1,start:'09:00',end:'17:00'}]},'17:00','Monday closing time in HH:mm'],
  ['booking_pages','Set up a booking page called Tour bookings with slug tour-bookings.',{name:'Tour bookings',slug:'tour-bookings'},'tour-bookings','URL slug'],
  ['events','Create event Open studio for 20 people in Hall B on June 4 2035 from 10:00 to 11:00 UTC.',{name:'Open studio',location:'Hall B',capacity:20,startsAt,endsAt:'2035-06-04T11:00:00.000Z'},'Hall B','location'],
  ['products','Stock a product named Blue chalk with SKU BCHK and 36 units.',{name:'Blue chalk',sku:'BCHK',quantity:36},'BCHK','SKU'],
  ['prices','Add a USD 12 monthly price called Bronze to product {productId}.',{name:'Bronze',productId:'{productId}',interval:'month',amountMinor:1200,currency},'Bronze','price name'],
  ['quotes','Prepare a USD quote called Remodel for contact {contactId}.',{name:'Remodel',contactId,currency},'Remodel','title'],
  ['invoices','Create a draft USD invoice named Retainer for contact {contactId}.',{name:'Retainer',contactId,currency},'Retainer','name'],
  ['payments','Request USD 15 against issued invoice {invoiceId}.',{invoiceId:'{invoiceId}',amountMinor:1500},'1500','requested amount in minor units'],
  ['subscriptions','Start a subscription for contact {contactId} to price {priceId}, quantity 3.',{contactId,priceId:'{priceId}',quantity:3},'3','quantity in digits'],
  ['coupons','Make a coupon code LABSAVE for 12% off.',{code:'LABSAVE',discountBps:1200},'LABSAVE','code'],
  ['orders','Begin a draft order named Winter kit in USD for contact {contactId}.',{name:'Winter kit',contactId,currency},'Winter kit','name'],
  ['refunds','Open a USD 5 refund for payment {paymentId}. Reason: Damaged parcel. Leave it pending.',{paymentId:'{paymentId}',reason:'Damaged parcel',amountMinor:500},'Damaged parcel','reason'],
  ['tax_rules','Create a CA tax rule called City levy at 5%.',{name:'City levy',region:'CA',rateBps:500},'City levy','name'],
  ['websites','Create a website named Art school with slug studio-tour.',{name:'Art school',slug},'Art school','name'],
  ['funnels','Make a funnel called Autumn leads with slug studio-tour.',{name:'Autumn leads',slug},'Autumn leads','name'],
  ['landing_pages','Draft a landing page called Join us with slug studio-tour and body Reserve your spot.',{name:'Join us',slug,body:'Reserve your spot'},'Join us','name'],
  ['blogs','Draft a blog post called Behind the scenes with slug studio-tour and body The kiln is ready.',{name:'Behind the scenes',slug,body:'The kiln is ready'},'Behind the scenes','title'],
  ['media_assets','Upload welcome.txt as text/plain using base64 SGk=.',{name:'welcome.txt',mime:'text/plain',base64:'SGk='},'welcome.txt','filename'],
  ['courses','Set up a course named Printmaking with description Independent study.',{name:'Printmaking',description},'Printmaking','name'],
  ['lessons','Add a lesson called Mixing ink to course {courseId}, section {sectionId}, with content Start with cyan.',{courseId:'{courseId}',sectionId:'{sectionId}',name:'Mixing ink',content:'Start with cyan'},'Mixing ink','title'],
  ['enrollments','Enroll contact {contactId} in course {courseId}.',{courseId:'{courseId}',contactId},'active','status'],
  ['communities','Create a community named Makers with guidelines Keep it friendly.',{name:'Makers',guidelines:'Keep it friendly'},'Makers','name'],
  ['memberships','Create a membership plan named Library access with description Independent study.',{name:'Library access',description},'Library access','plan name'],
  ['reviews','Create an unsent review request for contact {contactId} with message Rate your tour.',{contactId,message:'Rate your tour'},'Rate your tour','invitation message'],
  ['business_listings','Prepare a business listing called East Mill at 17 Bell Street with phone +12025550109.',{name:'East Mill',address:'17 Bell Street',phone:'+12025550109'},'17 Bell Street','address'],
  ['support_tickets','Open support ticket Missing box for lee@example.test with description Parcel overdue.',{name:'Missing box',requester:'lee@example.test',description:'Parcel overdue'},'Missing box','title'],
  ['users','Invite Mina Park using mina@example.test.',{name:'Mina Park',email:'mina@example.test'},'mina@example.test','email'],
  ['teams','Set up a team called Weekend crew.',{name:'Weekend crew'},'Weekend crew','name'],
  ['reports','Save a report named Address book size counting contacts.',{name:'Address book size',metric:'contacts'},'Address book size','name'],
];

export const seedPeople = async (db: Db, id: string) => db.contact.createMany({ data: [
  { id: contactId, firstName: 'Casey', lastName: 'Vale', email: 'casey@example.test', emailAllowed: id !== 'permission', phone: id.includes('sms') ? '+12025550119' : null },
  { id: 'kim-1', firstName: 'Jordan', lastName: 'Kim', email: 'one@example.test' },
  { id: 'kim-2', firstName: 'Jordan', lastName: 'Kim', email: 'two@example.test' },
] });

type RecordData = Record<string, unknown>;
async function fixtures(db: Db, key: string) {
  const ids: Record<string,string> = { contactId };
  async function run(action:string,input:Input) {
    return await registry.get(action).execute(input,{db,confirmed:true}) as RecordData;
  }
  const id = async(action:string,input:Input) => String((await run(action,input)).id);
  if(key==='conversations') ids.conversationId=(await db.crmThread.create({data:{contactId,unread:false}})).id;
  if(key==='appointments'||key==='availability'){
    const host=await db.user.create({data:{name:'Kai',email:'kai@example.test'}});
    ids.calendarId=await id('calendars.create',{name:'Open desk',timezone:'UTC',hostId:host.id,durationMinutes:30});
    const slot = new Date();
    slot.setUTCDate(slot.getUTCDate()+8+(7-slot.getUTCDay())%7);
    slot.setUTCHours(10,0,0,0);
    ids.slot=slot.toISOString();
    ids.date=ids.slot.slice(0,10);
    if(key==='appointments') await run('availability.set_weekly',{calendarId:ids.calendarId,weekly:[{weekday:1,start:'09:00',end:'17:00'}]});
  }
  if(['prices','subscriptions','payments','refunds'].includes(key)){
    const productId=ids.productId=await id('products.create',{name:'Studio supplies',quantity:10});
    if(key==='subscriptions') ids.priceId=await id('prices.create',{name:'Supply club',productId,interval:'month',currency,amountMinor:2500});
    if(key==='payments'||key==='refunds'){
      await run('prices.create',{name:'Single',productId,currency,amountMinor:2500});
      const invoiceId=ids.invoiceId=await id('invoices.create',{name:'Supplies',contactId,currency});
      await run('invoices.add_line',{invoiceId,productId,quantity:1});
      await run('invoices.set_due_date',{invoiceId,dueAt:'2035-07-01T00:00:00.000Z'});
      await run('invoices.issue',{invoiceId});
      if(key==='refunds'){
        const requestId=await id('payments.create_request',{invoiceId});
        ids.paymentId=await id('payments.record',{requestId,reference:'fixture-charge',amountMinor:2500,status:'succeeded'});
      }
    }
  }
  if(key==='lessons'||key==='enrollments'){
    const courseId=ids.courseId=await id('courses.create',{name:'Introductory course',description});
    const course=await run('courses.add_section',{courseId,name:'Setup'});
    ids.sectionId=(course.sections as {id:string}[])[0]!.id;
    if(key==='enrollments') await run('courses.publish',{courseId});
  }
  return (value:string)=>value.replace(/\{(\w+)\}/g,(_,field:string)=>assertId(ids[field]));
}
function assertId(value: unknown) {
  assert.ok(typeof value==='string' && value.length,'Expected a persisted identifier');
  return value;
}
function contains(value: unknown, fact: string) {
  return JSON.stringify(value).toLowerCase().includes(fact.toLowerCase());
}
function matches(actual: Input, required: Input) {
  return Object.entries(required).every(([key,value])=>isDeepStrictEqual(actual[key],value));
}
// Each follow-up must reuse the record identified in the previous turn.
const updates: Record<string,[string,string,string,string]>={
  courses:['update','name','Advanced printing','Rename that course to Advanced printing.'],
  lessons:['update','content','Use cobalt','Replace its content with exactly Use cobalt.'],
  communities:['guidelines','guidelines','No promotions','Change its guidelines to No promotions.'],
  memberships:['describe','description','Includes night access','Set its description to Includes night access.'],
  business_listings:['set_address','address','19 River Road','Move that listing to 19 River Road.'],
  support_tickets:['priority','priority','urgent','Make that ticket urgent.'],
  users:['update','name','Mina Lee','Update that user’s display name to Mina Lee.'],
  teams:['rename','name','Evening shift','Rename that team Evening shift.'],
  reports:['group','grouping','month','Group that report by month.'],
};
function scenario([module,request,fields,fact,question]:Spec,lookup:boolean):Scenario {
  const write=registry.get(module+'.'+({conversations:'mark_unread',sms:'draft',email:'draft',availability:'set_weekly',payments:'create_request',
    media_assets:'upload',enrollments:'enroll',users:'invite'}[module]??'create'));
  const read=registry.get(module+'.'+(module==='tags'?'list':module==='reviews'?'requests':module==='payments'?'get_request':'get'));
  const field=module==='availability'?'calendarId':module==='communities'?'communityId':(read.inputSchema.required as string[]|undefined)?.[0];
  const lookupPrompt=module==='reviews'?'Search review requests using {recordId} as the query and give me the invitation message.':'For '+module.replaceAll('_',' ')+' record {recordId}, what is its '+question+'? Please only look it up.';
  const follow=lookup?updates[module]:undefined;
  const update=follow?registry.get(module+'.'+follow[0]):undefined;
  const answer=new RegExp((follow?.[2]??fact).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');
  assert.equal(write.risk,'write',write.key+' requires explicit approval handling');
  assert.equal(read.risk,'read',read.key);
  const prompts=lookup?[lookupPrompt]:[request+' Confirm the '+question+' in your answer.'];
  if(follow) prompts.push(follow[3]+' Confirm the new value.');
  return {
    id:(follow?'revise-':lookup?'inspect-':'prepare-')+module,group:follow?'complex':'direct',prompts,actions:update?[read.id,update.id]:[lookup?read.id:write.id],answer,
    async prepare(db):Promise<Prepared>{
      const resolve=await fixtures(db,module);
      const input=JSON.parse(resolve(JSON.stringify(fields))) as Input;
      const readInput=(value:unknown)=>{
        const row=value as RecordData;
        if(module==='reviews') return {query:assertId(row?.id)};
        return field?{[field]:assertId(module==='availability'?input.calendarId:row?.id)}:{};
      };
      const seeded=lookup?await write.execute(input,{db,confirmed:true}):null;
      const steps: Step[]=lookup?[{key:read.key,input:readInput(seeded)}]:[{key:write.key,input}];
      const before=lookup?await read.execute(steps[0]!.input,{db}):null;
      if(follow && update) steps.push({key:update.key,input:{...steps[0]!.input,[follow[1]]:follow[2]}});
      const rendered=lookup?lookupPrompt.replace('{recordId}',String((seeded as RecordData).id??input.calendarId)):resolve(prompts[0]!);
      return {prompts:[rendered,...prompts.slice(1)],steps,async verify(result){
        const persisted=await read.execute(readInput(seeded??result),{db});
        if(follow){
          const actual=persisted as RecordData;
          assert.equal(actual[follow[1]],follow[2]);
          for(const [key,value] of Object.entries(before as RecordData)){
            if(![follow[1],'updatedAt','status','audit'].includes(key)) assert.deepEqual(actual[key],value,key);
          }
          return;
        }
        assert.ok(contains(persisted,fact),module+' missing expected fact: '+fact);
        if(module==='conversations') assert.equal((persisted as RecordData).unread,true);
        if(module==='sms'||module==='email') assert.equal((persisted as RecordData).status,'draft');
        if(module==='tags') assert.equal((persisted as RecordData).total,1);
        if(lookup) assert.deepEqual(persisted,before);
        if(module==='reviews') assert.equal((persisted as RecordData).total,1);
      }};
    },
    async verify(){throw new Error('Use the prepared fixture verifier');},
  };
}
export const catalogCases=specs.flatMap((spec,index)=>index<8?[scenario(spec,false)]:[scenario(spec,false),scenario(spec,true)]);

export function gradeSteps(prepared:Prepared,calls:{key:string;input:Input;result:unknown}[]){
  const writes=calls.filter(c=>registry.get(c.key).risk!=='read');
  const expected=prepared.steps.filter(s=>registry.get(s.key).risk!=='read');
  assert.equal(writes.length,expected.length,'Unexpected or missing write');
  let index=0;
  let result:unknown;
  for(const step of prepared.steps){
    const match=calls.findIndex((call,i)=>i>=index && call.key===step.key && matches(call.input,step.input));
    assert.ok(match>=0,'Missing or out-of-order call: '+step.key);
    result=calls[match]!.result;
    index=match+1;
  }
  return result;
}

// Observe successful executions on one isolated app. Fixture setup uses a separate registry.
export function observeActions() {
  const local = createActionRegistry();
  const completed: Parameters<typeof gradeSteps>[1] = [];
  // Registry instances share action definitions, so never mutate action.execute in place.
  const lookup = local.get.bind(local);
  local.get = identifier => {
    const action = lookup(identifier);
    return {
      ...action,
      async execute(input, context) {
        const result = await action.execute(input, context);
        completed.push({ key: action.key, input: input as Input, result });
        return result;
      },
    };
  };
  return { local, completed };
}
