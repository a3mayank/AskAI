import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import { createActionRegistry } from '../backend/src/registry/index.ts';
import { requestConfirmation } from '../backend/src/services/conversations/confirmations.ts';
import { examples, due, target, phone } from './scenarios/workflows.ts';
import { gradeSteps, seedPeople, observeActions } from './scenarios/catalog-workflows.ts';

const registry=createActionRegistry();
assert.equal(new Set(examples.map(x=>x.id)).size,100);
assert.equal(new Set(examples.map(x=>x.prompts.join('\n'))).size,100);
const modules=new Set(examples.flatMap(x=>x.actions.map(action=>registry.get(action).id.split('.')[0])));
assert.equal(modules.size,50);
const summary=examples.map(({id,group,prompts,actions,allowedAttempts,answer})=>({
  id,group,prompts,actions,allowedAttempts:allowedAttempts??[],expectedAnswer:answer.source,
}));
let passed=0;
for(const item of examples){
  const {db,directory}=await testDatabase();
  try{
    await seedPeople(db,item.id);
    const {local,completed:calls}=observeActions();
    const run=async(key:string,data:Record<string,unknown>)=>local.get(key).execute(data,{db});
    if(item.prepare){
      const plan=await item.prepare(db);
      assert.equal(calls.length,0);
      for(const step of plan.steps){
        await run(step.key,step.input);
      }
      assert.deepEqual(calls.map(call=>registry.get(call.key).id),item.actions);
      assert.throws(()=>gradeSteps(plan,[]));
      assert.throws(()=>gradeSteps(plan,[...calls,{key:'tasks.create',input:{title:'Unexpected'},result:null}]));
      assert.throws(()=>gradeSteps(plan,calls.map(call=>({...call,input:{invalid:true}}))));
      if(calls.length>1) assert.throws(()=>gradeSteps(plan,[...calls].reverse()));
      await plan.verify(gradeSteps(plan,calls));
    }else{
      const contactId=target;
      if(!['unsupported','typo'].includes(item.id)) await run('contacts.search',{query:item.id==='ambiguous'?'Jordan':'Casey'});
      switch(item.id){
        case 'typo': await run('contacts.create',{firstName:'Robin',lastName:'Finch',email:'robin@example.test'});break;
        case 'indirect': await run('tasks.create',{title:'Call Casey',contactId});break;
        case 'follow-up':await run('contacts.update',{contactId,phone});break;
        case 'permission':await assert.rejects(run('email.draft',{contactId,subject:'Demo',body:'Hello'}));break;
        case 'approval':{
          const id='approval-turn';
          const conversation=await db.conversation.create({data:{title:'Archive',activeExecutionId:id,activeExecutionExpiresAt:new Date(Date.now()+60000)}});
          const message=await db.chatMessage.create({data:{conversationId:conversation.id,position:1,role:'user',content:item.prompts[0]!}});
          await db.chatExecution.create({data:{id,messageId:message.id,provider:'offline'}});
          await assert.rejects(registry.get('contacts.archive').execute({contactId},{db,requestConfirmation:(key,input)=>requestConfirmation(db,id,registry.get(key),input)}));
          break;
        }
        case 'amend-task':
        case 'three-modules':{
          const {id:companyId}=await run('companies.create',{name:'Comet Works'}) as {id:string};
          await run('companies.link_contact',{companyId,contactId});
          const {id:taskId}=await run('tasks.create',{companyId,contactId,title:'Demo call',priority:'high'}) as {id:string};
          if(item.id==='amend-task')await run('tasks.set_due_date',{taskId,dueAt:due});
          break;
        }
        case 'lookup':case 'ambiguous':case 'unsupported':break;
        default:assert.fail(item.id);
      }
      await item.verify(db);
    }
    passed++;
  }catch(error){
    console.error(item.id,(error as Error).message.slice(0,135),JSON.stringify((error as {details?:unknown}).details)?.slice(0,190));
  }finally{
    await db.$disconnect();
    await rm(directory,{recursive:true,force:true});
  }
}
console.log('Offline reference workflows:',passed,'/',examples.length,'across',modules.size,'modules');
assert.equal(passed,examples.length);

const folder=new URL('../artifacts/evaluation-results/',import.meta.url);
await mkdir(folder,{recursive:true});
await writeFile(new URL('workflows.json',folder),JSON.stringify({
  method:'Offline reference execution with isolated SQLite fixtures. No model outputs or timings measured.',
  scenarios:passed,modules:[...modules].sort(),cases:summary,
},null,2)+'\n');
