import { ensureUnlinkedStage } from './record-links.ts';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, check, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M05', 'pipelines');
const identifier = z.strictObject({ pipelineId: name });
const stage = identifier.extend({ stageId: name });
const probability = z.int().min(0).max(100);
const config = z.object({
  id: name, name, archivedAt: z.string().nullable(), updatedAt: z.string(),
  stages: z.array(z.object({ id: name, name, position: z.int(), probability, _count: z.object({ opportunities: z.int() }) })),
});
const include = { stages: { orderBy: { position: 'asc' as const }, include: { _count: { select: { opportunities: true } } } } };
async function get(tx: Tx, id: string, active = true) {
  const pipeline = requireRecord(await tx.pipeline.findUnique({ where: { id }, include }), 'Pipeline not found');
  check(!active || !pipeline.archivedAt, 'Pipeline is archived');
  return pipeline;
}
async function edit(tx: Tx, id: string, change: (pipeline: Awaited<ReturnType<typeof get>>) => Promise<unknown>) {
  const pipeline = await get(tx, id);
  await change(pipeline);
  return tx.pipeline.update({ where: { id }, data: { updatedAt: new Date() }, include });
}
function unique(names: string[]) {
  check(new Set(names.map(n => n.toLowerCase())).size === names.length, 'Stage names must be distinct');
}
async function order(tx: Tx, ids: string[]) {
  // Temporary negative positions avoid unique key collisions when swapping stages.
  for (const [i, id] of ids.entries()) await tx.stage.update({ where: { id }, data: { position: -i - 1 } });
  for (const [i, id] of ids.entries()) await tx.stage.update({ where: { id }, data: { position: i + 1 } });
}
export const pipelinesModule: BusinessModule = {
  id: 'M05', key: 'pipelines', name: 'Pipelines', description: 'Configure ordered sales stages and win probabilities.',
  actions: [
    action(1, 'create', 'Create pipeline', 'Create a sales pipeline with optional ordered stage names.',
      z.strictObject({ name, stages: z.array(name).max(100).default([]) }), config, async (tx, { name, stages }) => {
        unique(stages);
        return tx.pipeline.create({ data: { name, stages: { create: stages.map((name, i) => ({ name, position: i + 1 })) } }, include });
      }),
    action(2, 'get', 'Get pipeline configuration', 'Read ordered stages, probabilities, IDs and deal counts.', identifier, config,
      (tx, data) => get(tx, data.pipelineId, false)),
    action(3, 'list', 'List pipelines', 'List sales pipelines with ordered stages, optionally including archived pipelines.',
      z.strictObject({ includeArchived: z.boolean().default(false), query: name.optional() }), z.object({ pipelines: z.array(config) }),
      async (tx, input) => ({ pipelines: await tx.pipeline.findMany({
        where: { archivedAt: input.includeArchived ? undefined : null, name: { contains: input.query } }, include, orderBy: { name: 'asc' },
      }) })),
    action(4, 'rename', 'Rename pipeline', 'Change the name of an active sales pipeline.',
      identifier.extend({ name }), config, (tx, { pipelineId, name }) =>
        edit(tx, pipelineId, () => tx.pipeline.update({ where: { id: pipelineId }, data: { name } }))),
    action(5, 'archive', 'Archive pipeline', 'Archive a pipeline after review when no open deals remain.', identifier, config,
      async (tx, { pipelineId }) => {
        await canArchive(tx, pipelineId);
        return tx.pipeline.update({ where: { id: pipelineId }, data: { archivedAt: new Date() }, include });
      }, async (tx, { pipelineId }) => {
        const row = await canArchive(tx, pipelineId);
        return reviewRecord(row, 'Archive pipeline', 'Hide this pipeline and preserve closed deals.', 'Archive', row.name + ' was archived.', row.stages.map(s => s.id));
      }),
    action(6, 'add_stage', 'Add pipeline stage', 'Append a stage with an optional percentage probability.',
      identifier.extend({ name, probability: probability.default(0) }), config, (tx, { pipelineId, name, probability }) =>
        edit(tx, pipelineId, row => {
          unique([...row.stages.map(s => s.name), name]);
          return tx.stage.create({ data: { name, probability, pipelineId, position: row.stages.length + 1 } });
        })),
    action(7, 'rename_stage', 'Rename pipeline stage', 'Change a stage name within this pipeline.',
      stage.extend({ name }), config, (tx, { pipelineId, stageId, name }) =>
        edit(tx, pipelineId, row => {
          unique(row.stages.map(s => s.id === stageId ? name : s.name));
          return tx.stage.update({ where: { id: stageId, pipelineId }, data: { name } });
        })),
    action(8, 'reorder_stages', 'Reorder pipeline stages', 'Supply every stage ID exactly once in desired order.',
      identifier.extend({ stageIds: z.array(name) }), config, (tx, { pipelineId, stageIds }) =>
        edit(tx, pipelineId, row => {
          check(row.stages.length === stageIds.length && new Set(stageIds).size === stageIds.length &&
            row.stages.every(s => stageIds.includes(s.id)), 'Provide every stage once');
          return order(tx, stageIds);
        })),
    action(9, 'remove_stage', 'Remove empty pipeline stage', 'Delete an unused stage after review.', stage, config,
      (tx, { pipelineId, stageId }) => edit(tx, pipelineId, async row => {
        emptyStage(row, stageId);
        await ensureUnlinkedStage(tx, stageId);
        await tx.stage.delete({ where: { id: stageId } });
        await order(tx, row.stages.filter(s => s.id !== stageId).map(s => s.id));
      }), async (tx, { pipelineId, stageId }) => {
        const row = await get(tx, pipelineId);
        await ensureUnlinkedStage(tx, stageId);
        const target = emptyStage(row, stageId);
        return reviewRecord(row, 'Remove stage', 'Remove “' + target.name + '” from this pipeline?', 'Remove', target.name + ' removed.', [stageId]);
      }),
    action(10, 'set_probability', 'Set stage win probability', 'Set the win probability percentage from 0 to 100.',
      stage.extend({ probability }), config, (tx, { pipelineId, stageId, probability }) =>
        edit(tx, pipelineId, () => tx.stage.update({ where: { id: stageId, pipelineId }, data: { probability } }))),
  ],
};
function emptyStage(row: Awaited<ReturnType<typeof get>>, id: string) {
  const target = requireRecord(row.stages.find(s => s.id === id) ?? null, 'Stage not found');
  check(!target._count.opportunities, 'Only empty stages can be removed');
  return target;
}
async function canArchive(tx: Tx, id: string) {
  const row = await get(tx, id);
  check(!await tx.opportunity.count({ where: { stage: { pipelineId: id }, status: 'open' } }), 'Move or close open deals first');
  return row;
}
