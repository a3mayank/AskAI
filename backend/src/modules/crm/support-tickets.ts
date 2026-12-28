import type { BusinessModule } from '../../registry/action-registry.ts';
import { workspace, name, body, check, z, user, contact, stamp, entry, log } from './workspace.ts';

const priority=z.enum(['low','normal','high','urgent']);
const hours={low:72,normal:24,high:8,urgent:2};
export const tickets=workspace('M47','support_tickets','Support ticket','ticketId',{
  requester:z.email(), description:body, ownerId:name.nullable(), contactId:name.nullable(),
  priority, notes:log, replies:log, resolvedAt:z.string().nullable(),
});
const ticket=z.strictObject({ticketId:name});
const a=tickets.action;
export const supportTicketsModule:BusinessModule={
  id:'M47',key:'support_tickets',name:'Support Tickets',description:'Requester conversations, internal notes, ticket owners, resolution and SLA deadlines.',
  actions:[
    a(1,'create','Create support ticket','Open a customer issue by email.',z.strictObject({name,requester:z.email(),description:body}),tickets.row,
      (tx,d)=>tickets.create(tx,{...d,status:'open',ownerId:null,contactId:null,priority:'normal',notes:[],replies:[],resolvedAt:null})),
    a(2,'get','Get ticket details','Read ownership, replies and internal notes.',ticket,tickets.row,(tx,d)=>tickets.get(tx,d.ticketId)),
    tickets.browse(3,'search','Search tickets'),
    a(4,'assign','Assign ticket owner','Select an active platform user for resolution.',ticket.extend({userId:name}),tickets.row,
      async(tx,d)=>{
        await user(tx,d.userId);
        return tickets.save(tx,await tickets.get(tx,d.ticketId),{ownerId:d.userId});
      }),
    a(5,'priority','Set ticket priority','Adjust the SLA deadline from the original creation time.',ticket.extend({priority}),tickets.row,
      async(tx,d)=>tickets.save(tx,await tickets.get(tx,d.ticketId),{priority:d.priority})),
    a(6,'set_status','Update ticket status','Move between open, pending, resolved and closed. Resolve before closing.',ticket.extend({status:z.enum(['open','pending','resolved','closed'])}),tickets.row,
      async(tx,d)=>{
        const row=await tickets.get(tx,d.ticketId);
        check(d.status!=='closed'||row.status==='resolved','Resolve first');
        check(row.status!=='closed'||d.status==='open','Reopen first');
        return tickets.save(tx,row,{status:d.status,resolvedAt:['resolved','closed'].includes(d.status)?row.resolvedAt??stamp():null});
      }),
    a(7,'note','Add internal ticket note','Append an internal-only note to the support record.',ticket.extend({text:body}),tickets.row,
      async(tx,d)=>{
        const row=await tickets.get(tx,d.ticketId);
        return tickets.save(tx,row,{notes:[...row.notes,entry(d.text)]});
      }),
    a(8,'reply','Reply to ticket requester','Record a simulated outgoing reply, excluding internal notes.',ticket.extend({text:body}),tickets.row,
      async(tx,d)=>{
        const row=await tickets.get(tx,d.ticketId);
        check(row.status!=='closed','Reopen first');
        return tickets.save(tx,row,{replies:[...row.replies,entry(d.text)]});
      },tickets.review('Send simulated reply')),
    a(9,'link','Link ticket to contact','Associate a CRM contact with this issue.',ticket.extend({contactId:name}),tickets.row,
      async(tx,d)=>{
        await contact(tx,d.contactId);
        return tickets.save(tx,await tickets.get(tx,d.ticketId),{contactId:d.contactId});
      }),
    a(10,'sla','Get ticket SLA status','Evaluate resolution against 2, 8, 24 or 72 hours by urgency.',ticket,
      z.object({dueAt:z.string(),status:name,remainingMinutes:z.int()}),async(tx,d)=>{
        const row=await tickets.get(tx,d.ticketId);
        const due=Date.parse(row.createdAt)+hours[row.priority]*3600000;
        const delta=due-(row.resolvedAt?Date.parse(row.resolvedAt):Date.now());
        return {dueAt:new Date(due).toISOString(),status:delta<0?'breached':row.resolvedAt?'met':'open',remainingMinutes:Math.floor(delta/60000)};
      }),
  ],
};
