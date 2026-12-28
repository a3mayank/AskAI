import { z } from 'zod';
import { check, name, requireRecord, type Tx } from './operations.ts';

export const recordType = z.enum(['contact', 'company', 'lead', 'opportunity', 'pipeline', 'stage', 'task']);
export const reference = z.strictObject({ recordType, recordId: name });
export type Reference = z.output<typeof reference>;
export const linkedRecord = reference.extend({ recordName: z.string() });

export async function describe(tx: Tx, ref: Reference, writing = false) {
  const where = { id: ref.recordId };
  const missing = ref.recordType + ' was not found';
  let recordName: string;
  switch (ref.recordType) {
    case 'contact': {
      const row = requireRecord(await tx.contact.findUnique({ where }), missing);
      check(!writing || !row.archivedAt, 'Select an active contact');
      recordName = [row.firstName, row.lastName].filter(Boolean).join(' ');
      break;
    }
    case 'company':
    case 'pipeline': {
      const row = requireRecord(ref.recordType === 'company'
        ? await tx.company.findUnique({ where, select: { name: true, archivedAt: true } })
        : await tx.pipeline.findUnique({ where, select: { name: true, archivedAt: true } }), missing);
      check(!writing || !row.archivedAt, 'Select an active record');
      recordName = row.name;
      break;
    }
    case 'lead': recordName = requireRecord(await tx.lead.findUnique({ where }), missing).name; break;
    case 'opportunity': recordName = requireRecord(await tx.opportunity.findUnique({ where }), missing).name; break;
    case 'stage': {
      const row = requireRecord(await tx.stage.findUnique({ where, include: { pipeline: true } }), missing);
      check(!writing || !row.pipeline.archivedAt, 'Select an active pipeline');
      recordName = row.pipeline.name + ' / ' + row.name;
      break;
    }
    case 'task': recordName = requireRecord(await tx.task.findUnique({ where }), missing).title; break;
  }
  return { recordType: ref.recordType, recordId: ref.recordId, recordName };
}

export async function moveLinks(tx: Tx, recordType: 'contact' | 'company', source: string, target: string) {
  const where = { recordType, recordId: source };
  for (const { noteId } of await tx.noteLink.findMany({ where })) {
    const link = { noteId, recordType, recordId: target };
    await tx.noteLink.upsert({ where: { noteId_recordType_recordId: link }, create: link, update: {} });
  }
  for (const { tagId } of await tx.tagLink.findMany({ where })) {
    const link = { tagId, recordType, recordId: target };
    await tx.tagLink.upsert({ where: { tagId_recordType_recordId: link }, create: link, update: {} });
  }
  const values = await tx.fieldValue.findMany({ where: { field: { recordType }, recordId: source } });
  for (const { fieldId } of values) {
    const duplicate = await tx.fieldValue.findUnique({ where: { fieldId_recordId: { fieldId, recordId: target } } });
    if (!duplicate) await tx.fieldValue.update({ where: { fieldId_recordId: { fieldId, recordId: source } }, data: { recordId: target } });
  }
  await tx.noteLink.deleteMany({ where });
  await tx.tagLink.deleteMany({ where });
}

export async function ensureUnlinkedStage(tx: Tx, recordId: string) {
  const where = { recordType: 'stage', recordId };
  check(!await tx.fieldValue.count({ where: { recordId, field: { recordType: 'stage' } } }), 'Clear custom field values before removing the stage');
  check(!await tx.noteLink.count({ where }) && !await tx.tagLink.count({ where }),
    'Detach notes and remove tags before removing this stage');
}

export async function linkSnapshot(tx: Tx, recordType: 'contact' | 'company', recordId: string) {
  const where = { recordType, recordId };
  const notes = await tx.noteLink.findMany({ where, select: { noteId: true }, orderBy: { noteId: 'asc' } });
  const tags = await tx.tagLink.findMany({ where, select: { tagId: true }, orderBy: { tagId: 'asc' } });
  const fields = await tx.fieldValue.findMany({ where: { field: { recordType }, recordId }, orderBy: { fieldId: 'asc' } });
  return { fieldVersions: fields.map(item => item.fieldId + ':' + item.updatedAt.toISOString()), noteIds: notes.map(row => row.noteId), tagIds: tags.map(row => row.tagId) };
}
