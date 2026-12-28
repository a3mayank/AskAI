import { z } from 'zod';
import { operations, name, page, check, requireRecord, reviewRecord, type Tx } from './operations.ts';
import type { WorkspaceRecord } from '../../database/generated/client.ts';

export { z, name, page, check, requireRecord };
export const body = z.string().trim().min(1).max(5000);
export const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
export const names = z.array(name).max(100).refine(values => new Set(values).size === values.length, 'Remove duplicate entries');
export const base = z.object({ id: name, name, status: name, createdAt: z.string(), updatedAt: z.string() });
export const stamp = () => new Date().toISOString();
export const entry = (text: string) => ({ text, at: stamp() });
export const log = z.array(z.object({ text: body, at: z.string() }));
export async function contact(tx: Tx, id: string) {
  return requireRecord(await tx.contact.findFirst({ where: { id, archivedAt: null } }), 'Active contact required');
}
export async function user(tx: Tx, id: string) {
  return requireRecord(await tx.user.findFirst({ where: { id, active: true } }), 'Active user required');
}
export function add(ids: string[], id: string) {
  check(!ids.includes(id), 'Already linked');
  return [...ids, id];
}
export function remove(ids: string[], id: string) {
  check(ids.includes(id), 'Link missing');
  return ids.filter(value => value !== id);
}

export function workspace<S extends z.ZodRawShape>(moduleId: string, kind: string, label: string, field: string, shape: S) {
  const action = operations(moduleId, kind);
  const row = base.extend(shape);
  type Row = z.output<typeof row>;
  type Fields = z.output<z.ZodObject<S>> & { name: string; status: string };
  function unpack(record: WorkspaceRecord): Row {
    const { data, ...meta } = record;
    return row.parse({ ...data as object, ...meta, createdAt: meta.createdAt.toISOString(), updatedAt: meta.updatedAt.toISOString() });
  }
  function pack({ name, status, ...fields }: Fields) {
    const { id, createdAt, updatedAt, kind, ...data } = fields as Record<string, unknown>;
    return { name, status, data: JSON.parse(JSON.stringify(data)) };
  }
  async function create(tx: Tx, values: Fields, id?: string) {
    return unpack(await tx.workspaceRecord.create({ data: { id, kind, ...pack(values) } }));
  }
  async function get(tx: Tx, id: string) {
    return unpack(requireRecord(await tx.workspaceRecord.findFirst({ where: { id, kind } }), label + ' not found'));
  }
  async function save(tx: Tx, record: Row, changes: Partial<Fields>) {
    return unpack(await tx.workspaceRecord.update({ where: { id: (base.parse(record)).id, kind },
      data: pack({ ...record, ...changes } as Fields) }));
  }
  async function all(tx: Tx) {
    return (await tx.workspaceRecord.findMany({ where: { kind }, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] })).map(unpack);
  }
  function review(title: string) {
    return async (tx: Tx, input: Record<string, unknown>) => {
      const r = base.parse(await get(tx, name.parse(input[field])));
      return reviewRecord({ ...r, updatedAt: new Date(r.updatedAt) }, title, title + ' for ' + r.name + '?',
        title, JSON.stringify(input), [r.id]);
    };
  }
  function browse(number: number, key: string, title: string) {
    return action(number, key, title, 'Find ' + kind.replaceAll('_', ' ') + ' by name, status or matching details.',
      searchInput, searchOutput, search);
  }
  const searchInput=z.strictObject({ ...page, query:name.optional(), status:name.optional() });
  const searchOutput=z.object({total:z.int(),items:z.array(row)});
  async function search(tx:Tx,{offset,limit,query,status}:z.output<typeof searchInput>) {
    const items=(await all(tx)).filter(record=>{
      const r=base.parse(record);
      return (!status || r.status===status) && (!query || JSON.stringify(record).toLowerCase().includes(query.toLowerCase()));
    });
    return {total:items.length,items:items.slice(offset,offset+limit)};
  }
  return { action, row, create, get, save, all, browse, review, searchInput, searchOutput, search };
}
