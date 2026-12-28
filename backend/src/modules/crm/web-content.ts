import { z } from 'zod';
import { check, date, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import type { Prisma, WebContent } from '../../database/generated/client.ts';

export const kind = z.enum(['websites', 'funnels', 'landing_pages', 'blogs']);
export type Kind = z.output<typeof kind>;
export const slug = z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const intro = z.string().trim().max(3000);
export const body = z.string().trim().max(20000);
export const seo = z.strictObject({ title: name, description: z.string().trim().min(1).max(320) });
export const part = z.strictObject({ id: name, name, body, assetId: name.nullable() });
export const site = z.strictObject({ name, pages: z.array(part).max(40), homeId: name.nullable(), navigation: z.array(name), seo: seo.nullable() });
export const landing = z.strictObject({ name, body, sections: z.array(part).max(40), seo: seo.nullable(),
  formId: name.nullable(), formRevision: z.int().nullable() });
export const post = z.strictObject({ name, body, authorId: name.nullable(), categories: z.array(name), seo: seo.nullable(), assetId: name.nullable() });
export const funnel = z.strictObject({ name, steps: z.array(z.strictObject({ id: name, name, landingPageId: name.nullable() })).max(30), goalId: name.nullable() });
export const schemas = { websites: site, landing_pages: landing, blogs: post, funnels: funnel };
export const search = z.strictObject({ ...page, query: name.optional(), published: z.boolean().optional() });
export const create = z.strictObject({ name, slug });
export const overview = z.object({ id: name, kind, name, slug, publishedAt: z.string().nullable(), scheduledAt: z.string().nullable(),
  updatedAt: z.string(), live: z.boolean(), path: z.string(), unpublishedChanges: z.boolean() });
export const listing = z.object({ total: z.int(), items: z.array(overview) });
export const order = z.array(name).max(40);
export const partInput = part.omit({ id: true }).extend({ assetId: name.nullable().default(null) });
export const seoInput = { seo: seo.nullable() };
export type Data = Prisma.InputJsonObject;
export type Shape<K extends Kind> = z.output<(typeof schemas)[K]>;
export function recordSchema<T extends z.ZodType>(schema: T) {
  return overview.extend({ draft: schema, published: schema.nullable() });
}
export function visible(row: WebContent) {
  return !!row.published && !!row.publishedAt && row.publishedAt.getTime() <= Date.now();
}
export function view(row: WebContent) {
  const live = visible(row);
  return { ...row, live, path: '/api/showcase/' + row.kind + '/' + row.slug,
    scheduledAt: live ? null : row.scheduledAt, unpublishedChanges: JSON.stringify(row.draft) !== JSON.stringify(row.published) };
}
export async function fetchContent<K extends Kind>(tx: Tx, kind: K, id: string) {
  const row = requireRecord(await tx.webContent.findFirst({ where: { id, kind } }), 'Choose an existing ' + kind + ' record');
  return { ...row, draft: schemas[kind].parse(row.draft) as Shape<K> };
}
export async function list(tx: Tx, kind: Kind, input: z.output<typeof search>) {
  const { limit, offset, query, published } = input;
  const now = new Date();
  const where = { kind, OR: query ? [{ name: { contains: query } }, { slug: { contains: query } }] : undefined,
    AND: published === undefined ? undefined : published ? [{ publishedAt: { lte: now } }] : [{ OR: [{ publishedAt: null }, { publishedAt: { gt: now } }] }] };
  const items = await tx.webContent.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: offset, take: limit });
  return { total: await tx.webContent.count({ where }), items: items.map(view) };
}
export async function start(tx: Tx, kind: Kind, data: z.output<typeof create>, draft: Data) {
  check(!await tx.webContent.findUnique({ where: { kind_slug: { kind, slug: data.slug } } }), 'This slug is already used in this module');
  return view(await tx.webContent.create({ data: { kind, name: data.name, slug: data.slug, draft } }));
}
export function reorder<T extends { id: string }>(rows: T[], ids: string[]) {
  check(ids.length === rows.length && new Set(ids).size === ids.length, 'Include each ID exactly once');
  return ids.map(id => requireRecord(rows.find(row => row.id === id) ?? null, 'Unknown ID in order'));
}
export async function edit<K extends Kind>(tx: Tx, kind: K, id: string, change: (draft: Shape<K>) => void) {
  const row = await fetchContent(tx, kind, id);
  check(!row.scheduledAt || visible(row), 'Unschedule the pending post before editing it');
  change(row.draft);
  const draft = schemas[kind].parse(row.draft);
  return view(await tx.webContent.update({ where: { id, updatedAt: row.updatedAt }, data: { name: draft.name, draft } }));
}
export async function asset(tx: Tx, id?: string | null) {
  if (id) requireRecord(await tx.mediaFile.findUnique({ where: { id }, select: { id: true } }), 'Media asset not found');
}
export async function form(tx: Tx, id: string) {
  const row = requireRecord(await tx.crmForm.findUnique({ where: { id } }), 'Form not found');
  check(!!row.publishedRevision && !!row.published, 'Choose a published form');
  return row;
}
export async function author(tx: Tx, id: string) {
  return requireRecord(await tx.user.findFirst({ where: { id, active: true } }), 'Choose an active CRM user as author');
}
export async function publishedPage(tx: Tx, id: string) {
  const row = await fetchContent(tx, 'landing_pages', id);
  check(visible(row), 'Publish linked landing pages first');
  return row;
}
async function ready(tx: Tx, area: Kind, id: string) {
  const row = await fetchContent(tx, area, id);
  const links: string[] = [];
  const draft = row.draft;
  if ('pages' in draft) {
    check(!!draft.homeId && draft.pages.some(item => item.id === draft.homeId), 'Set a home page before publishing');
    links.push(...draft.pages.map(item => item.id));
  } else if ('steps' in draft) {
    check(!!draft.goalId && draft.steps.length >= 2 && draft.steps[0]?.id !== draft.goalId, 'Choose at least two steps and a goal after entry');
    for (const item of draft.steps) {
      check(!!item.landingPageId, 'Link a published landing page to each step');
      const target = await publishedPage(tx, item.landingPageId);
      links.push(target.id, target.publishedAt!.toISOString());
    }
  } else if ('authorId' in draft) {
    check(!!draft.body && !!draft.authorId, 'Supply article content and assign an author');
    await author(tx, draft.authorId);
    links.push(draft.authorId);
  } else {
    check(!!draft.body || draft.sections.length > 0, 'Add landing page content');
    if (draft.formId) {
      const linked = await form(tx, draft.formId);
      check(linked.publishedRevision === draft.formRevision, 'Reattach the latest form revision');
      links.push(draft.formId, String(draft.formRevision));
    }
  }
  return { row, links };
}
export async function publish(tx: Tx, area: Kind, id: string, when?: string) {
  const { row } = await ready(tx, area, id);
  const at = when ? new Date(when) : new Date();
  check(!when || at.getTime() > Date.now(), 'Schedule a future publication');
  check(!when || !visible(row), 'Unpublish the current article before scheduling');
  check(!!when || !visible(row) || JSON.stringify(row.draft) !== JSON.stringify(row.published), 'Already published');
  return view(await tx.webContent.update({ where: { id, updatedAt: row.updatedAt }, data: {
    published: row.draft, publishedAt: at, scheduledAt: when ? at : null,
  } }));
}
export async function unpublish(tx: Tx, area: Kind, id: string) {
  const row = await fetchContent(tx, area, id);
  check(!!row.publishedAt, 'Already unpublished');
  return view(await tx.webContent.update({ where: { id }, data: { publishedAt: null, scheduledAt: null } }));
}
export async function review(tx: Tx, area: Kind, id: string, when?: string) {
  const { row, links } = await ready(tx, area, id);
  check(!when || Date.parse(when) > Date.now() && !visible(row), 'Choose an unpublished draft and future time');
  check(!!when || !visible(row) || JSON.stringify(row.draft) !== JSON.stringify(row.published), 'Already published');
  const title = when ? 'Schedule article' : 'Publish ' + row.name;
  return reviewRecord(row, title, 'Local preview /showcase/' + area + '/' + row.slug + (when ? ' at ' + when : ' now') +
    '. Publish the current saved draft?', when ? 'Schedule' : 'Publish', 'Publication saved locally.', links);
}
export const futureDate = date.refine(value => Date.parse(value) > Date.now(), 'Choose a future publication time');
