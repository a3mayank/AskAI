import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../database/generated/client.ts';
import { companyTransaction } from '../modules/crm/companies/company.service.ts';
import { type Tx } from '../modules/crm/operations.ts';
import { hashToken } from '../modules/crm/media-assets.ts';
import { kind, visible, site, post, landing, funnel } from '../modules/crm/web-content.ts';

function escape(value: unknown) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
function paragraph(value: string) {
  return '<p>' + escape(value).replaceAll('\n', '<br>') + '</p>';
}
function html(page: { name: string; seo: { title: string; description: string } | null }, body: string) {
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="description" content="' + escape(page.seo?.description ?? '') + '"><title>' + escape(page.seo?.title ?? page.name) +
    '</title><body><main><small>Local CRM preview</small><h1>' + escape(page.name) + '</h1>' + body + '</main></body></html>';
}
async function attachment(tx: Tx, id: string | null) {
  if (!id) return '';
  const file = await tx.mediaFile.findUnique({ where: { id }, select: { name: true, alt: true } });
  return file ? '<p>Attachment: ' + escape(file.name) + ' · ' + escape(file.alt) + '</p>' : '';
}
async function renderLanding(tx: Tx, data: unknown, next = '') {
  const page = landing.parse(data);
  let content = paragraph(page.body);
  for (const part of page.sections) {
    content += '<h2>' + escape(part.name) + '</h2>' + paragraph(part.body) + await attachment(tx, part.assetId);
  }
  if (page.formId) {
    const form = await tx.crmForm.findUnique({ where: { id: page.formId, publishedRevision: page.formRevision } });
    if (form && Array.isArray(form.published)) {
      content += '<fieldset disabled><legend>' + escape(form.name) + ' · preview</legend>';
      for (const field of form.published) {
        if (field && typeof field === 'object' && !Array.isArray(field)) content += '<p><label>' + escape(field.label) + ' <input disabled></label></p>';
      }
      content += '</fieldset>';
    } else content += '<p>This form revision is unavailable.</p>';
  }
  return html(page, content + next);
}
async function render(tx: Tx, type: string, slug: string, key: string | undefined, visitor: string) {
  const parsed = kind.safeParse(type);
  if (!parsed.success) return null;
  const row = await tx.webContent.findUnique({ where: { kind_slug: { kind: type, slug } } });
  if (!row || !visible(row)) return null;
  if (type === 'blogs') {
    if (key) return null;
    const draft = post.parse(row.published);
    const writer = await tx.user.findUnique({ where: { id: draft.authorId! }, select: { name: true } });
    return html(draft, paragraph(writer?.name ?? 'Editorial team') + paragraph(draft.categories.join(' · ')) +
      await attachment(tx, draft.assetId) + paragraph(draft.body));
  }
  if (type === 'websites') {
    const draft = site.parse(row.published);
    const target = draft.pages.find(item => item.id === (key ?? draft.homeId));
    if (!target) return null;
    const menu = draft.navigation.map(id => draft.pages.find(item => item.id === id))
      .map(item => item ? '<a href="?step=' + encodeURIComponent(item.id) + '">' + escape(item.name) + '</a>' : '').join(' · ');
    return html(draft, '<nav>' + menu + '</nav><h2>' + escape(target.name) + '</h2>' + paragraph(target.body) + await attachment(tx, target.assetId));
  }
  if (type === 'landing_pages') return key ? null : renderLanding(tx, row.published);
  const journey = funnel.parse(row.published);
  const index = key ? journey.steps.findIndex(step => step.id === key) : 0;
  const step = journey.steps[index];
  if (!step?.landingPageId) return null;
  const revision = row.publishedAt!.toISOString();
  const previous = journey.steps[index - 1];
  if (previous && !await tx.funnelVisit.findFirst({ where: { funnelId: row.id, visitor, revision, stepId: previous.id } })) return null;
  const target = await tx.webContent.findFirst({ where: { id: step.landingPageId, kind: 'landing_pages' } });
  if (!target || !visible(target)) return null;
  const keyData = { funnelId: row.id, stepId: step.id, visitor, revision };
  await tx.funnelVisit.upsert({ where: { funnelId_revision_stepId_visitor: keyData }, create: keyData, update: {} });
  const after = journey.steps[index + 1];
  const link = after ? '<p><a href="?step=' + encodeURIComponent(after.id) + '">Next: ' + escape(after.name) + '</a></p>' : '<p>Journey complete</p>';
  return renderLanding(tx, target.published, link);
}

export function contentRoutes(app: FastifyInstance, db: PrismaClient) {
  app.get<{ Params: { kind: string; slug: string }; Querystring: { step?: string } }>('/showcase/:kind/:slug', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)askJourney=([a-f0-9]{48})(?:;|$)/)?.[1];
    const visitor = cookie ?? randomBytes(24).toString('hex');
    const { kind, slug } = request.params;
    const result = await companyTransaction(db, tx => render(tx, kind, slug, request.query.step, createHash('sha256').update(visitor).digest('hex')));
    if (!result) return reply.code(404).send({ message: 'Page not available' });
    if (!cookie && kind === 'funnels') reply.header('Set-Cookie', 'askJourney=' + visitor + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800');
    return reply.type('text/html; charset=utf-8').send(result);
  });
  app.get<{ Params: { token: string } }>('/media/:token', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox");
    const row = await db.assetLink.findUnique({ where: { tokenHash: hashToken(request.params.token) }, include: { asset: true } });
    if (!row || row.expiresAt.getTime() <= Date.now() || row.version !== row.asset.version) return reply.code(404).send({ message: 'Link unavailable' });
    reply.header('Content-Disposition', 'attachment; filename="download"; filename*=UTF-8\'\'' + encodeURIComponent(row.asset.name).replaceAll("'", '%27'));
    return reply.type(row.asset.mime).send(Buffer.from(row.asset.bytes));
  });
}
