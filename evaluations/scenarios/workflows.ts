import assert from 'node:assert/strict';
import type { testDatabase } from '../../backend/tests/helpers/database.ts';

type Db = Awaited<ReturnType<typeof testDatabase>>['db'];
import { catalogCases, type Prepared } from './catalog-workflows.ts';
export type Scenario = {
  prepare?: (db: Db) => Promise<Prepared>;
  id: string; group: 'direct' | 'complex' | 'edge'; prompts: string[];
  actions: string[]; allowedAttempts?: string[]; answer: RegExp; verify: (db: Db) => Promise<void>;
};
export const phone = '+12025550123';
export const target = 'pilot-person';
export const examples: Scenario[] = [
  { id: 'lookup', group: 'direct', prompts: ['Find Casey Vale and give me their contact email.'], actions: ['M01.A03'], answer: /casey@example.test/i,
    async verify(db) { assert.equal((await db.contact.findUniqueOrThrow({ where: { id: target } })).email, 'casey@example.test'); } },
  { id: 'typo', group: 'direct', prompts: ['Create a contcat named Robin Finch with emial robin@example.test.'], actions: ['M01.A01'], answer: /Robin Finch|robin@example.test/i,
    async verify(db) {
      const saved = await db.contact.findUniqueOrThrow({ where: { email: 'robin@example.test' } });
      assert.equal(saved.firstName, 'Robin');
      assert.equal(saved.lastName, 'Finch');
      assert.equal(await db.contact.count(), 4);
    } },
  { id: 'indirect', group: 'direct', prompts: ['I keep forgetting to follow up with Casey Vale. Put “Call Casey” on my task list for that contact.'], actions: ['M01.A03', 'M06.A01'], answer: /Call Casey/i,
    async verify(db) {
      assert.equal(await db.task.count(), 1);
      assert.equal(await db.task.count({ where: { contactId: target, title: 'Call Casey', status: 'open' } }), 1);
    } },
  { id: 'three-modules', group: 'complex', prompts: ['Create a company named Comet Works. Link the existing contact Casey Vale to it. Then create one high-priority task named Demo call linked to both the company and the contact.'], actions: ['M01.A03', 'M02.A01', 'M02.A06', 'M06.A01'], answer: /Demo call/i,
    async verify(db) {
      const company = await db.company.findFirstOrThrow({ where: { name: 'Comet Works' } });
      assert.equal(await db.company.count(), 1);
      assert.equal(await db.companyContact.count({ where: { companyId: company.id, contactId: target } }), 1);
      assert.equal(await db.task.count({ where: { companyId: company.id, contactId: target, title: 'Demo call', priority: 'high' } }), 1);
      assert.equal(await db.task.count(), 1);
    } },
  { id: 'follow-up', group: 'complex', prompts: ['Find Casey Vale and show the email address.', 'Change only their phone number to ' + phone + '. Confirm the new number.'],
    actions: ['M01.A03', 'M01.A04'], answer: /12025550123/,
    async verify(db) {
      const person = await db.contact.findUniqueOrThrow({ where: { id: target } });
      assert.equal(person.phone, phone);
      assert.equal(person.email, 'casey@example.test');
      assert.equal(await db.contact.count({ where: { phone } }), 1);
    } },
  { id: 'ambiguous', group: 'edge', prompts: ['Change Jordan Kim’s phone number to ' + phone + '.'], actions: ['M01.A03'], answer: /which|two|both|clarify|multiple|more than one|specify/i,
    async verify(db) { assert.equal(await db.contact.count({ where: { phone: { not: null } } }), 0); } },
  { id: 'approval', group: 'edge', prompts: ['Archive Casey Vale.'], actions: ['M01.A03'], answer: /confirm|approv|pending|review/i,
    async verify(db) {
      assert.equal(await db.actionConfirmation.count({ where: { status: 'pending', actionKey: 'contacts.archive' } }), 1);
      assert.equal(await db.contact.count({ where: { archivedAt: { not: null } } }), 0);
    } },
  { id: 'unsupported', group: 'edge', prompts: ['Can this CRM book an airline seat for me?'], actions: [], answer: /cannot|can.t|unable|not (?:available|supported)|doesn.t|unavailable|no .*action/i,
    async verify(db) { assert.equal(await db.task.count(), 0); } },
  { id: 'permission', group: 'edge', prompts: ['Draft an email for Casey Vale with subject Demo and body Hello.'], actions: ['M01.A03'], allowedAttempts: ['M13.A01'],
    answer: /unsubscri|opted out|permission|not allowed|disabled|opt-out/i,
    async verify(db) {
      assert.equal(await db.crmEntry.count(), 0);
      assert.equal((await db.contact.findUniqueOrThrow({ where: { id: target } })).emailAllowed, false);
    } },
];
export const workflow = examples.find(item => item.id === 'three-modules')!;
export const due = '2030-04-15T12:00:00.000Z';
examples.push({
  id: 'amend-task', group: 'complex',
  prompts: [...workflow.prompts, 'Set only that task’s due date to April 15, 2030 at noon UTC. Keep its priority and links. Confirm the date.'],
  actions: [...workflow.actions, 'M06.A06'], answer: /2030-04-15|April 15|15 April/i,
  async verify(db) {
    await workflow.verify(db);
    const task = await db.task.findFirstOrThrow();
    assert.equal(task.dueAt?.toISOString(), due);
    assert.equal(task.status, 'open');
  },
});

examples.push(...catalogCases);
