import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, reviewRecord, requireRecord } from './operations.ts';
import { create, edit, fetchContent, funnel, list, listing, order, publish, publishedPage, recordSchema, reorder, review, search, start, view, visible } from './web-content.ts';

const action = operations('M36', 'funnels');
const key = z.strictObject({ funnelId: name });
const step = key.extend({ stepId: name });
const detail = recordSchema(funnel);
export const funnelsModule: BusinessModule = {
  id: 'M36', key: 'funnels', name: 'Funnels', description: 'Publish ordered journeys through local landing pages and measure unique simulated visitor progression.',
  actions: [
    action(1, 'create', 'Create funnel', 'Start a local funnel draft with a stable slug and no steps.', create, detail,
      (tx, data) => start(tx, 'funnels', data, { name: data.name, steps: [], goalId: null })),
    action(2, 'get', 'Get funnel definition', 'Read ordered steps, landing page links and the goal of a funnel.', key, detail,
      async (tx, data) => view(await fetchContent(tx, 'funnels', data.funnelId))),
    action(3, 'list', 'List funnels', 'Find local funnels by name, slug or visibility.', search, listing, (tx, data) => list(tx, 'funnels', data)),
    action(4, 'add_step', 'Add funnel step', 'Append a uniquely named step and optionally link a published landing page.',
      key.extend({ name, landingPageId: name.optional() }), detail, async (tx, data) => {
        if (data.landingPageId) await publishedPage(tx, data.landingPageId);
        return edit(tx, 'funnels', data.funnelId, draft => {
          check(!draft.steps.some(item => item.name === data.name), 'Choose a distinct step name');
          draft.steps.push({ id: randomUUID(), name: data.name, landingPageId: data.landingPageId ?? null });
        });
      }),
    action(5, 'reorder', 'Reorder funnel steps', 'Replace the order with every step ID exactly once.',
      key.extend({ stepIds: order }), detail, (tx, data) => edit(tx, 'funnels', data.funnelId, draft => { draft.steps = reorder(draft.steps, data.stepIds); })),
    action(6, 'remove_step', 'Remove funnel step', 'After approval remove one draft step. Clear its goal if necessary and keep its linked page.',
      step, detail, (tx, data) => edit(tx, 'funnels', data.funnelId, draft => {
        check(draft.steps.some(item => item.id === data.stepId), 'Step not found');
        draft.steps = draft.steps.filter(item => item.id !== data.stepId);
        if (draft.goalId === data.stepId) draft.goalId = null;
      }), async (tx, data) => {
        const row = await fetchContent(tx, 'funnels', data.funnelId);
        const item = requireRecord(row.draft.steps.find(s => s.id === data.stepId) ?? null, 'Step not found');
        return reviewRecord(row, 'Remove funnel step', 'Remove ' + item.name + ' from ' + row.name + '?', 'Remove', 'Draft updated.', [item.id]);
      }),
    action(7, 'link_page', 'Link landing page to step', 'Choose an existing published landing page for a draft funnel step.',
      step.extend({ landingPageId: name }), detail, async (tx, data) => {
        await publishedPage(tx, data.landingPageId);
        return edit(tx, 'funnels', data.funnelId, draft => {
          requireRecord(draft.steps.find(item => item.id === data.stepId) ?? null, 'Step not found').landingPageId = data.landingPageId;
        });
      }),
    action(8, 'set_goal', 'Set funnel conversion goal', 'A conversion occurs when a visitor reaches a selected step after entry.',
      step, detail, (tx, data) => edit(tx, 'funnels', data.funnelId, draft => {
        check(draft.steps.findIndex(item => item.id === data.stepId) > 0, 'Choose a step after entry');
        draft.goalId = data.stepId;
      })),
    action(9, 'publish', 'Publish funnel', 'After approval activate an ordered local visitor path. Publishing a new revision starts new metrics.',
      key, detail, (tx, data) => publish(tx, 'funnels', data.funnelId), (tx, data) => review(tx, 'funnels', data.funnelId)),
    action(10, 'metrics', 'Get funnel conversion metrics', 'Show unique local visitor sessions per step, goals reached and conversion percentage on the live revision.',
      key, z.object({ visitors: z.int(), conversions: z.int(), percent: z.number(), steps: z.array(z.object({ id: name, name, visits: z.int() })) }),
      async (tx, data) => {
        const row = await fetchContent(tx, 'funnels', data.funnelId);
        check(visible(row), 'Publish the funnel first');
        const live = funnel.parse(row.published);
        const counts = await tx.funnelVisit.groupBy({ by: ['stepId'], where: { funnelId: row.id, revision: row.publishedAt!.toISOString() }, _count: { _all: true } });
        const steps = live.steps.map(item => ({ id: item.id, name: item.name, visits: counts.find(c => c.stepId === item.id)?._count._all ?? 0 }));
        const visitors = steps[0]?.visits ?? 0;
        const conversions = steps.find(item => item.id === live.goalId)?.visits ?? 0;
        return { visitors, conversions, percent: visitors ? Math.round(10000 * conversions / visitors) / 100 : 0, steps };
      }),
  ],
};
