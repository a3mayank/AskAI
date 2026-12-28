import { createApp } from '../src/app.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';

test('M09 and M10 keep smart lists current and protect field dependencies', async context => {
  const { directory, db } = await testDatabase();
  context.after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
  const registry = createActionRegistry();
  const run = (id: string, input: unknown, confirmed = false) => registry.get(id).execute(input, { db, confirmed });
  const person = await db.contact.create({ data: { firstName: '=2+2', email: 'test@example.test' } });
  const contact = { recordType: 'contact' };
  const field = await run('M10.A01', { ...contact, label: 'Amount', type: 'number' }) as { id: string };
  const fieldId = field.id;
  const recordId = person.id;
  await assert.rejects(run('M10.A01', { ...contact, label: ' amount ', type: 'text' }));
  await run('M10.A04', { fieldId, label: 'Renewal amount' });
  await run('M10.A05', { fieldId, helpText: 'Annual amount' });
  await run('M10.A06', { fieldId, validation: { min: 0, max: 1000 } });
  await assert.rejects(run('M10.A09', { fieldId, recordId, value: -10 }));
  await assert.rejects(run('M10.A09', { fieldId, recordId, value: '850' }));
  await run('M10.A09', { fieldId, recordId, value: 850 });
  await assert.rejects(run('M10.A06', { fieldId, validation: { max: 100 } }));
  const detail = await run('M10.A02', { fieldId }) as { values: { value: number }[] };
  assert.equal(detail.values[0]?.value, 850);
  assert.deepEqual((await run('M10.A03', contact) as { total: number }).total, 1);
  const choice = await run('M10.A01', { ...contact, label: 'Tier', type: 'dropdown' }) as { id: string };
  const option = { fieldId: choice.id, option: 'Gold' };
  await run('M10.A07', option);
  const selection = { fieldId: choice.id, recordId, value: 'Gold' };
  await run('M10.A09', selection);
  await run('M10.A08', option);
  await assert.rejects(run('M10.A09', selection));
  assert.equal((await db.fieldValue.findUniqueOrThrow({ where: { fieldId_recordId: { fieldId: choice.id, recordId } } })).value, 'Gold');
  const rule = { field: 'custom:' + fieldId, operator: 'gte', value: 500 };
  const data = { ...contact, name: 'Renewals', rules: [rule] };
  await assert.rejects(run('M09.A01', { ...data, recordType: 'company' }));
  await assert.rejects(run('M09.A01', { ...data, rules: [{ ...rule, value: '500' }] }));
  const { id: listId } = await run('M09.A01', data) as { id: string };
  const list = { listId };
  await run('M09.A04', { ...list, name: 'Renewals 2027' });
  assert.deepEqual(await run('M09.A02', list), (await run('M09.A03', { query: 'Renewals' }) as { lists: unknown[] }).lists[0]);
  const preview = await run('M09.A06', list) as { records: { recordId: string }[] };
  assert.equal(preview.records[0]?.recordId, recordId);
  const csv = await run('M09.A08', list) as { csv: string };
  assert.ok(csv.csv.includes("'=2+2"));
  const app = createApp({ db });
  try {
    const read = async (key: string, input: object) => {
      const response = await app.inject({ method: 'POST', url: '/actions/' + key + '/execute', payload: { input: { ...input, offset: 0, limit: 20 } } });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().result;
    };
    const fields = await read('custom_fields.list', { includeArchived: false, query: 'Renewal' });
    assert.equal(fields.fields[0].id, fieldId);
    assert.equal((await read('custom_fields.get', { fieldId })).values[0].value, 850);
    const lists = await read('smart_lists.list', { query: 'Renewals' });
    assert.equal(lists.lists[0].id, listId);
    const matches = await read('smart_lists.preview', list);
    assert.equal(matches.labels[rule.field], fields.fields[0].label);
    assert.equal(matches.records[0].values[rule.field], 850);
    const exported = await read('smart_lists.export', list);
    assert.equal(exported.nextOffset, null);
    assert.ok(exported.csv.includes(fields.fields[0].label));
  } finally {
    await app.close();
  }
  await run('M10.A09', { fieldId, recordId, value: 100 });
  assert.deepEqual(await run('M09.A07', list), { total: 0 });
  const copy = await run('M09.A09', { ...list, name: 'Follow-up' }) as { id: string };
  await run('M09.A05', { ...list, mode: 'any', rules: [rule, { field: 'email', operator: 'contains', value: 'example.test' }] });
  assert.deepEqual(await run('M09.A07', list), { total: 1 });
  assert.deepEqual(await run('M09.A07', { listId: copy.id }), { total: 0 });
  await assert.rejects(run('M10.A10', { fieldId }, true));
  for (const id of [listId, copy.id]) {
    await assert.rejects(run('M09.A10', { listId: id }), { code: 'CONFIRMATION_REQUIRED' });
    await run('M09.A10', { listId: id }, true);
  }
  await assert.rejects(run('M10.A10', { fieldId }), { code: 'CONFIRMATION_REQUIRED' });
  await run('M10.A10', { fieldId }, true);
  await assert.rejects(run('M10.A09', { fieldId, recordId, value: 10 }));
  assert.equal(await db.fieldValue.count({ where: { fieldId } }), 1);
  assert.equal(await db.contact.count(), 1);
});
