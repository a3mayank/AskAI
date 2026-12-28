import { randomUUID } from 'node:crypto';
import { emitEvent } from './triggers.ts';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, page, requireRecord, check, reviewRecord, type Tx } from './operations.ts';
import { reference, describe, linkedRecord, recordType } from './record-links.ts';

const action = operations('M08', 'tags');
const identifier = z.strictObject({ tagId: name });
const link = identifier.extend(reference.shape);
const merge = z.strictObject({ sourceTagId: name, targetTagId: name });
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const tag = z.object({ id: name, name, color, _count: z.object({ links: z.int() }) });
const include = { _count: { select: { links: true } } };
const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.tag.findUnique({ where: { id }, include }), 'Tag not found');
}
async function unique(tx: Tx, label: string, id?: string) {
  const normalizedName = normalize(label);
  const existing = await tx.tag.findUnique({ where: { normalizedName } });
  check(!existing || existing.id === id, 'A tag with this name already exists. Use that tag or choose a different name.');
  return normalizedName;
}
async function unused(tx: Tx, id: string) {
  const row = await get(tx, id);
  check(!row._count.links, 'Only unused tags can be deleted');
  return row;
}
async function pair(tx: Tx, data: z.output<typeof merge>) {
  check(data.sourceTagId !== data.targetTagId, 'Select two different tags');
  const source = await get(tx, data.sourceTagId);
  const target = await get(tx, data.targetTagId);
  const links = await tx.tagLink.findMany({ where: { tagId: { in: [source.id, target.id] } },
    orderBy: [{ tagId: 'asc' }, { recordType: 'asc' }, { recordId: 'asc' }] });
  return { source, target, links };
}
export const tagsModule: BusinessModule = {
  id: 'M08', key: 'tags', name: 'Tags', description: 'Organize and label CRM records, consolidate labels and measure usage.',
  actions: [
    action(1, 'create', 'Create tag', 'Create a case-insensitive unique label with optional #RRGGBB hex color.',
      z.strictObject({ name, color: color.optional() }), tag, async (tx, data) =>
        tx.tag.create({ data: { ...data, normalizedName: await unique(tx, data.name) }, include })),
    action(2, 'list', 'List tags', 'Find labels by name or attached record, with usage counts.',
      z.strictObject({ ...page, query: name.optional(), record: reference.optional() }),
      z.object({ tags: z.array(tag), total: z.int() }), async (tx, { query, record, limit, offset }) => {
        const where = { normalizedName: { contains: query ? normalize(query) : undefined }, links: record ? { some: record } : undefined };
        return { tags: await tx.tag.findMany({ where, include, orderBy: { normalizedName: 'asc' }, take: limit, skip: offset }),
          total: await tx.tag.count({ where }) };
      }),
    action(3, 'rename', 'Rename tag', 'Change a label on every linked record.', identifier.extend({ name }), tag,
      async (tx, { tagId, name }) => {
        await get(tx, tagId);
        return tx.tag.update({ where: { id: tagId }, data: { name, normalizedName: await unique(tx, name, tagId) }, include });
      }),
    action(4, 'set_color', 'Set tag color', 'Set a tag color using a six-digit hex code starting with #.',
      identifier.extend({ color }), tag, async (tx, { tagId, color }) => {
        await get(tx, tagId);
        return tx.tag.update({ where: { id: tagId }, data: { color }, include });
      }),
    action(5, 'delete_unused', 'Delete unused tag', 'Delete a label with no linked records after review.', identifier,
      z.object({ tagId: name }), async (tx, { tagId }) => {
        await unused(tx, tagId);
        await tx.tag.delete({ where: { id: tagId } });
        return { tagId };
      }, async (tx, { tagId }) => {
        const row = await unused(tx, tagId);
        return reviewRecord(row, 'Delete unused tag', 'Permanently delete this unused label?', 'Delete tag', row.name + ' deleted.');
      }),
    action(6, 'apply', 'Apply tag to record', 'Add a label once to a CRM record using its singular recordType and ID.',
      link, tag, async (tx, input) => {
        await get(tx, input.tagId);
        await describe(tx, input, true);
        const existing = await tx.tagLink.findUnique({ where: { tagId_recordType_recordId: input } });
        if (!existing) await tx.tagLink.create({ data: input });
        if (!existing && input.recordType === 'contact') {
          await emitEvent(tx, 'tag.applied', randomUUID(), input.recordId, { tagId: input.tagId });
        }
        return get(tx, input.tagId);
      }),
    action(7, 'remove', 'Remove tag from record', 'Remove a single assignment and retain the tag.',
      link, tag, async (tx, input) => {
        await tx.tagLink.deleteMany({ where: input });
        return get(tx, input.tagId);
      }),
    action(8, 'list_records', 'List records with tag', 'Show names, types and IDs of records with this label, optionally by type.',
      identifier.extend({ ...page, recordType: recordType.optional() }),
      z.object({ records: z.array(linkedRecord), total: z.int() }), async (tx, { tagId, recordType, limit, offset }) => {
        await get(tx, tagId);
        const where = { tagId, recordType };
        const rows = await tx.tagLink.findMany({ where, take: limit, skip: offset, orderBy: [{ recordType: 'asc' }, { recordId: 'asc' }] });
        return { records: await Promise.all(rows.map(row => describe(tx, reference.parse({ recordType: row.recordType, recordId: row.recordId })))),
          total: await tx.tagLink.count({ where }) };
      }),
    action(9, 'merge', 'Merge tags', 'Move assignments to the target without duplicates, then delete the source after review.',
      merge, tag, async (tx, data) => {
        const { source, target, links } = await pair(tx, data);
        for (const item of links.filter(item => item.tagId === source.id)) {
          const row = { ...item, tagId: target.id };
          await tx.tagLink.upsert({ where: { tagId_recordType_recordId: row }, create: row, update: {} });
        }
        await tx.tag.delete({ where: { id: source.id } });
        return get(tx, target.id);
      }, async (tx, data) => {
        const { source, target, links } = await pair(tx, data);
        return {
          title: 'Merge tags', description: 'Move ' + source._count.links + ' assignments, keep the target color and delete the source tag.',
          records: [source, target].map((row, i) => ({ id: row.id, name: row.name, label: i ? 'Keep target' : 'Delete source', updatedAt: row.updatedAt.toISOString() })),
          relationshipIds: links.map(item => JSON.stringify([item.tagId, item.recordType, item.recordId])),
          confirmLabel: 'Merge tags', outcome: source.name + ' merged into ' + target.name + '.',
        };
      }),
    action(10, 'usage', 'View tag usage counts', 'Count tag applications by CRM record type and in total.',
      identifier, z.object({ tagId: name, total: z.int(), counts: z.array(z.object({ recordType, count: z.int() })) }),
      async (tx, { tagId }) => {
        const row = await get(tx, tagId);
        const groups = await tx.tagLink.groupBy({ by: ['recordType'], where: { tagId }, _count: { _all: true }, orderBy: { recordType: 'asc' } });
        return { tagId, total: row._count.links, counts: groups.map(group => ({ recordType: group.recordType, count: group._count._all })) };
      }),
  ],
};
