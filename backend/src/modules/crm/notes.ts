import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, page, check, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { reference, describe, linkedRecord } from './record-links.ts';

const action = operations('M07', 'notes');
const identifier = z.strictObject({ noteId: name });
const link = identifier.extend(reference.shape);
const body = z.string().trim().min(1).max(20000);
const note = z.object({
  id: name, body, version: z.int(), pinned: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
  links: z.array(linkedRecord),
});
const include = { links: { orderBy: [{ recordType: 'asc' as const }, { recordId: 'asc' as const }] } };
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.note.findUnique({ where: { id }, include }), 'Note not found');
}
async function detail(tx: Tx, row: Awaited<ReturnType<typeof get>>) {
  return { ...row, links: await Promise.all(row.links.map(item => describe(tx, reference.parse({
    recordType: item.recordType, recordId: item.recordId,
  })))) };
}
function pin(number: number, pinned: boolean) {
  const key = pinned ? 'pin' : 'unpin';
  return action(number, key, pinned ? 'Pin note' : 'Unpin note', 'Set whether a note appears first in search results.',
    identifier, note, async (tx, { noteId }) => {
      await get(tx, noteId);
      return detail(tx, await tx.note.update({ where: { id: noteId }, data: { pinned }, include }));
    });
}
export const notesModule: BusinessModule = {
  id: 'M07', key: 'notes', name: 'Notes', description: 'Write, attach, pin and inspect revision history for CRM notes.',
  actions: [
    action(1, 'create', 'Create note', 'Write a note, optionally linked to one CRM record using its singular recordType and ID.',
      z.strictObject({ body, record: reference.optional() }), note, async (tx, { body, record }) => {
        if (record) await describe(tx, record, true);
        const row = await tx.note.create({ data: {
          body, revisions: { create: { version: 1, body } }, links: record ? { create: record } : undefined,
        }, include });
        return detail(tx, row);
      }),
    action(2, 'get', 'Get note', 'Read current note text, version, pin and linked records.', identifier, note,
      async (tx, input) => detail(tx, await get(tx, input.noteId))),
    action(3, 'search', 'Search notes', 'Find notes by text, pin state or linked record. Pinned notes appear first.',
      z.strictObject({ ...page, query: z.string().trim().min(1).max(500).optional(), record: reference.optional(), pinned: z.boolean().optional() }),
      z.object({ notes: z.array(note), total: z.int() }), async (tx, { query, record, pinned, offset, limit }) => {
        const where = { body: { contains: query }, pinned, links: record ? { some: record } : undefined };
        const rows = await tx.note.findMany({ where, include, take: limit, skip: offset,
          orderBy: [{ pinned: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }] });
        return { notes: await Promise.all(rows.map(row => detail(tx, row))), total: await tx.note.count({ where }) };
      }),
    action(4, 'update', 'Update note', 'Replace text, saving a revision. Supply expectedVersion to protect concurrent edits.',
      identifier.extend({ body, expectedVersion: z.int().positive().optional() }), note, async (tx, { noteId, body, expectedVersion }) => {
        const row = await get(tx, noteId);
        check(expectedVersion === undefined || row.version === expectedVersion, 'Note changed. Read the latest version first.');
        if (body === row.body) return detail(tx, row);
        const version = row.version + 1;
        return detail(tx, await tx.note.update({ where: { id: noteId, version: row.version },
          data: { body, version, revisions: { create: { version, body } } }, include }));
      }),
    action(5, 'delete', 'Delete note', 'Permanently delete a note, links and revisions after confirmation.',
      identifier, z.object({ noteId: name }), async (tx, { noteId }) => {
        await get(tx, noteId);
        await tx.note.delete({ where: { id: noteId } });
        return { noteId };
      }, async (tx, { noteId }) => {
        const row = await get(tx, noteId);
        return reviewRecord({ ...row, name: row.body.slice(0, 120) }, 'Delete note',
          'Permanently remove all ' + row.version + ' revisions and ' + row.links.length + ' links.',
          'Delete note', 'Note deleted.', row.links.map(l => l.recordType + ':' + l.recordId));
      }),
    action(6, 'attach', 'Attach note to record', 'Link an existing note to another CRM record without duplicating the note.',
      link, note, async (tx, input) => {
        await get(tx, input.noteId);
        await describe(tx, input, true);
        await tx.noteLink.upsert({ where: { noteId_recordType_recordId: input }, create: input, update: {} });
        return detail(tx, await get(tx, input.noteId));
      }),
    action(7, 'detach', 'Detach note from record', 'Remove one record link while retaining the note and other links.',
      link, note, async (tx, input) => {
        await tx.noteLink.deleteMany({ where: input });
        return detail(tx, await get(tx, input.noteId));
      }),
    pin(8, true), pin(9, false),
    action(10, 'history', 'View note revision history', 'Show saved text versions newest first with timestamps.',
      identifier.extend(page), z.object({ revisions: z.array(z.object({ version: z.int(), body, createdAt: z.string() })), total: z.int() }),
      async (tx, { noteId, limit, offset }) => {
        const row = await get(tx, noteId);
        return { revisions: await tx.noteRevision.findMany({ where: { noteId }, orderBy: { version: 'desc' }, take: limit, skip: offset }), total: row.version };
      }),
  ],
};
