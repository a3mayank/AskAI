import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';

test('M04–M06 handle a sales workflow, review gates, and invalid transitions', async context => {
  const { directory, db } = await testDatabase();
  context.after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
  const registry = createActionRegistry();
  const run = (id: string, input: unknown, confirmed = false) => registry.get(id).execute(input, { db, confirmed });
  const owner = 'Taylor Reed';
  await db.user.create({ data: { name: owner, email: 'taylor@example.test' } });
  const pipeline = await run('M05.A01', { name: 'Sales', stages: ['Discovery', 'Proposal'] }) as { id: string; stages: { id: string }[] };
  const pipelineId = pipeline.id;
  const stageId = pipeline.stages[0]!.id;
  const other = pipeline.stages[1]!.id;
  await run('M05.A04', { pipelineId, name: 'Inbound' });
  await run('M05.A06', { pipelineId, name: 'Negotiation' });
  await run('M05.A07', { pipelineId, stageId, name: 'Intro' });
  await run('M05.A10', { pipelineId, stageId, probability: 25 });
  const last = (await db.stage.findFirstOrThrow({ where: { name: 'Negotiation' } })).id;
  await assert.rejects(run('M05.A08', { pipelineId, stageIds: [other, other, stageId] }));
  await run('M05.A08', { pipelineId, stageIds: [other, stageId, last] });
  assert.deepEqual(await run('M05.A02', { pipelineId }), (await run('M05.A03', {}) as { pipelines: unknown[] }).pipelines[0]);
  assert.equal((await db.stage.findUniqueOrThrow({ where: { id: stageId } })).position, 2);
  const deal = await run('M04.A01', { name: 'Annual contract' }) as { id: string };
  const opportunityId = deal.id;
  await run('M04.A04', { opportunityId, amount: 199.95 });
  await run('M04.A05', { opportunityId, stageId });
  await run('M04.A06', { opportunityId, owner });
  const dueAt = '2027-02-01T12:00:00Z';
  await run('M04.A07', { opportunityId, expectedClose: dueAt });
  assert.deepEqual(await run('M04.A02', { opportunityId }), (await run('M04.A03', { pipelineId }) as { opportunities: unknown[] }).opportunities[0]);
  await assert.rejects(run('M05.A09', { pipelineId, stageId }, true));
  await assert.rejects(run('M05.A05', { pipelineId }, true));
  await run('M05.A09', { pipelineId, stageId: last }, true);
  const task = await run('M06.A01', { title: 'Call buyer', opportunityId }) as { id: string };
  const taskId = task.id;
  await run('M06.A04', { taskId, description: 'Discuss renewal' });
  await run('M06.A05', { taskId, owner });
  await run('M06.A06', { taskId, dueAt });
  await run('M06.A07', { taskId, priority: 'high' });
  await run('M06.A08', { taskId });
  await run('M06.A09', { taskId });
  assert.deepEqual(await run('M06.A02', { taskId }), (await run('M06.A03', { opportunityId, query: 'renewal' }) as { tasks: unknown[] }).tasks[0]);
  for (const [id, input] of [['M04.A08', { opportunityId }], ['M04.A09', { opportunityId }],
    ['M06.A10', { taskId }], ['M05.A05', { pipelineId }]] as const) {
    await assert.rejects(run(id, input), { code: 'CONFIRMATION_REQUIRED' });
    assert.ok((await registry.get(id).preview!(db, input)).outcome);
    await run(id, input, true);
    if (id === 'M04.A08') {
      await assert.rejects(run('M04.A09', input, true));
      await run('M04.A10', input);
    }
  }
  await assert.rejects(run('M06.A09', { taskId }));
  assert.equal((await db.task.findUniqueOrThrow({ where: { id: taskId } })).opportunityId, opportunityId);
  assert.equal((await db.opportunity.findUniqueOrThrow({ where: { id: opportunityId } })).status, 'lost');
});
