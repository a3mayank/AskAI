import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { kind } from './web-content.ts';

const action = operations('M39', 'media_assets');
const key = z.strictObject({ assetId: name });
const folder = z.string().trim().min(1).max(180).regex(/^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*)?$/);
const filename = name.refine(value => !/[\\/\u0000-\u001f]/.test(value) && !['.', '..'].includes(value), 'Use a filename without directories');
const alt = z.string().trim().max(500);
const mime = z.enum(['text/plain', 'image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
const content = { mime, base64: z.base64().min(4).max(174764).describe('Standard base64 of at most 128 KiB of synthetic content. No URLs or paths.') };
const info = z.object({ id: name, name: filename, mime, folder, alt, size: z.int(), version: z.int(), updatedAt: z.string() });
export const meta = { id: true, name: true, mime: true, folder: true, alt: true, size: true, version: true, updatedAt: true } as const;
const ref = z.object({ id: name, name, kind: kind.or(z.literal('lessons')), draft: z.boolean(), published: z.boolean() });
export function hashToken(input: string) {
  return createHash('sha256').update(input).digest('hex');
}
function decode(data: z.output<z.ZodObject<typeof content>>) {
  const bytes = Buffer.from(data.base64, 'base64');
  check(bytes.length > 0 && bytes.length <= 131072 && bytes.toString('base64') === data.base64, 'Use valid base64 up to 128 KiB');
  const signatures = { 'image/png': '89504e470d0a1a0a', 'image/jpeg': 'ffd8ff', 'application/pdf': '255044462d' };
  if (data.mime === 'text/plain') check(Buffer.from(bytes.toString('utf8')).equals(bytes) && !bytes.includes(0), 'Use UTF-8 plain text');
  else if (data.mime === 'image/webp') check(bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP', 'Invalid WebP signature');
  else check(bytes.toString('hex', 0, 8).startsWith(signatures[data.mime]), 'Content does not match declared MIME type');
  return { bytes, mime: data.mime, size: bytes.length };
}
async function get(tx: Tx, assetId: string) {
  return requireRecord(await tx.mediaFile.findUnique({ where: { id: assetId }, select: meta }), 'Asset not found');
}
function used(value: unknown, id: string): boolean {
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, part]) => key === 'assetId' ? part === id : used(part, id));
}
async function refs(tx: Tx, id: string) {
  const all = await tx.webContent.findMany({ orderBy: { id: 'asc' } });
  const lessons = await tx.workspaceRecord.findMany({ where: { kind: 'lessons', data: { path: '$.assetId', equals: id } } });
  return [...lessons.map(row => ({ id: row.id, name: row.name, kind: 'lessons', draft: row.status === 'draft', published: row.status === 'published' })),
    ...all.flatMap(row => {
    const draft = used(row.draft, id);
    const published = !!row.publishedAt && used(row.published, id);
    return draft || published ? [{ id: row.id, name: row.name, kind: row.kind, draft, published }] : [];
  })];
}
async function review(tx: Tx, assetId: string, replace: boolean) {
  const row = await get(tx, assetId);
  const links = await refs(tx, assetId);
  check(!links.length, 'Detach the asset from all drafts and live or scheduled content first');
  const title = replace ? 'Replace file' : 'Delete asset';
  return reviewRecord(row, title, title + ' ' + row.name + ' v' + row.version + '? Existing access links will stop working.',
    title, replace ? 'File replaced.' : 'Asset removed.');
}
export const mediaAssetsModule: BusinessModule = {
  id: 'M39', key: 'media_assets', name: 'Media Assets', description: 'Small local image and document files, folder organization, usage, and expiring download links.',
  actions: [
    action(1, 'upload', 'Upload media asset', 'Store supplied synthetic file bytes locally. No external fetching. For text use mime text/plain and base64 UTF-8.',
      z.strictObject({ name: filename, ...content, folder: folder.default('/'), alt: alt.default('') }), info,
      (tx, data) => tx.mediaFile.create({ data: { name: data.name, folder: data.folder, alt: data.alt, ...decode(data) }, select: meta })),
    action(2, 'get', 'Get asset metadata', 'Read asset name, alt text, MIME type, size and file version without loading file data.',
      key, info, (tx, data) => get(tx, data.assetId)),
    action(3, 'search', 'Search media assets', 'Find assets by filename, alt text, MIME type and folder.',
      z.strictObject({ ...page, query: name.optional(), folder: folder.optional(), mime: mime.optional() }),
      z.object({ total: z.int(), items: z.array(info) }), async (tx, { query, limit, offset, ...filter }) => {
        const where = { ...filter, OR: query ? [{ name: { contains: query } }, { alt: { contains: query } }] : undefined };
        return { total: await tx.mediaFile.count({ where }), items: await tx.mediaFile.findMany({ where, select: meta, take: limit, skip: offset,
          orderBy: [{ name: 'asc' }, { id: 'asc' }] }) };
      }),
    action(4, 'rename', 'Rename media asset', 'Update the safe display filename. Existing links retain their file version.',
      key.extend({ name: filename }), info, (tx, data) => tx.mediaFile.update({ where: { id: data.assetId }, data: { name: data.name }, select: meta })),
    action(5, 'set_alt', 'Set asset alt text', 'Set an accessible alternative for a local asset or clear with an empty string.',
      key.extend({ alt }), info, (tx, data) => tx.mediaFile.update({ where: { id: data.assetId }, data: { alt: data.alt }, select: meta })),
    action(6, 'move', 'Move asset to folder', 'Set a virtual folder like /brand/photos. Use / for the root. No filesystem access.',
      key.extend({ folder }), info, (tx, data) => tx.mediaFile.update({ where: { id: data.assetId }, data: { folder: data.folder }, select: meta })),
    action(7, 'replace', 'Replace asset file', 'Replace the bytes on an unreferenced file after approval. Invalidate all old links.',
      key.extend(content), info, async (tx, data) => {
        await review(tx, data.assetId, true);
        const file = decode(data);
        await tx.assetLink.deleteMany({ where: { assetId: data.assetId } });
        return tx.mediaFile.update({ where: { id: data.assetId }, data: { ...file, version: { increment: 1 } }, select: meta });
      }, async (tx, data) => {
        const file = decode(data);
        const card = await review(tx, data.assetId, true);
        return { ...card, description: card.description + ' New file: ' + file.mime + ' · ' + file.size + ' bytes.' };
      }),
    action(8, 'references', 'List asset references', 'Identify CRM content linking this file in drafts, scheduled posts or live versions.',
      key, z.object({ total: z.int(), items: z.array(ref) }), async (tx, data) => {
        await get(tx, data.assetId);
        const items = await refs(tx, data.assetId);
        return { total: items.length, items };
      }),
    action(9, 'access_link', 'Generate asset access link', 'Generate a local bearer download path for this exact version. Valid for 1 to 60 minutes.',
      key.extend({ minutes: z.int().min(1).max(60).default(10) }), z.object({ path: name, expiresAt: z.string(), version: z.int() }),
      async (tx, data) => {
        const row = await get(tx, data.assetId);
        const token = randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + data.minutes * 60000);
        await tx.assetLink.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        await tx.assetLink.create({ data: { assetId: row.id, tokenHash: hashToken(token), expiresAt, version: row.version } });
        return { path: '/api/media/' + token, version: row.version, expiresAt };
      }),
    action(10, 'delete', 'Delete unreferenced asset', 'After approval delete unused local media and invalidate all access links.',
      key, info, async (tx, data) => {
        await review(tx, data.assetId, false);
        return tx.mediaFile.delete({ where: { id: data.assetId }, select: meta });
      }, (tx, data) => review(tx, data.assetId, false)),
  ],
};
