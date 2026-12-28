import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, reviewRecord, type Tx } from './operations.ts';
import { asset, body, create, edit, fetchContent, form, funnel, landing, list, listing, order, partInput, publish, recordSchema,
  reorder, review, search, seoInput, start, unpublish, view } from './web-content.ts';

const action = operations('M37', 'landing_pages');
const key = z.strictObject({ landingPageId: name });
const detail = recordSchema(landing);
async function withdraw(tx: Tx, id: string) {
  const row = await fetchContent(tx, 'landing_pages', id);
  check(!!row.publishedAt, 'Page is already offline');
  const journeys = await tx.webContent.findMany({ where: { kind: 'funnels', publishedAt: { not: null } } });
  check(!journeys.some(item => funnel.parse(item.published).steps.some(step => step.landingPageId === id)), 'A live funnel uses this page. Relink and republish the funnel first');
  return row;
}
export const landingPagesModule: BusinessModule = {
  id: 'M37', key: 'landing_pages', name: 'Landing Pages', description: 'Build conversion pages with versioned CRM form links, sections, SEO and local publishing.',
  actions: [
    action(1, 'create', 'Create landing page', 'Create a draft landing page using a unique lowercase slug and optional introductory text.',
      create.extend({ body: body.default('') }), detail, (tx, data) => start(tx, 'landing_pages', data,
        { name: data.name, body: data.body, sections: [], formId: null, formRevision: null, seo: null })),
    action(2, 'get', 'Get landing page', 'Read the draft, published content, section IDs and form link.', key, detail,
      async (tx, data) => view(await fetchContent(tx, 'landing_pages', data.landingPageId))),
    action(3, 'search', 'Search landing pages', 'Filter conversion pages by name, slug and publication state.', search, listing,
      (tx, data) => list(tx, 'landing_pages', data)),
    action(4, 'update', 'Update landing page content', 'Edit draft heading, introductory copy or a named section by sectionId. Plain text only.',
      key.extend({ name: name.optional(), body: body.optional(), sectionId: name.optional() }), detail,
      (tx, data) => edit(tx, 'landing_pages', data.landingPageId, draft => {
        check(!!data.name || data.body !== undefined, 'Provide a change');
        const target = data.sectionId ? draft.sections.find(item => item.id === data.sectionId) : draft;
        check(!!target, 'Unknown section');
        if (data.name) target.name = data.name;
        if (data.body !== undefined) target.body = data.body;
      })),
    action(5, 'add_section', 'Add landing page section', 'Append a titled text section with an optional CRM media attachment.',
      key.extend({ section: partInput }), detail, async (tx, input) => {
        await asset(tx, input.section.assetId);
        return edit(tx, 'landing_pages', input.landingPageId, draft => { draft.sections.push({ id: randomUUID(), ...input.section }); });
      }),
    action(6, 'reorder', 'Reorder landing page sections', 'Provide each existing sectionId once in the desired order.',
      key.extend({ sectionIds: order }), detail, (tx, data) => edit(tx, 'landing_pages', data.landingPageId, draft => {
        draft.sections = reorder(draft.sections, data.sectionIds);
      })),
    action(7, 'attach_form', 'Attach form to landing page', 'Link the published CRM form revision for a local preview, or pass null to detach it.',
      key.extend({ formId: name.nullable() }), detail, async (tx, data) => {
        const linked = data.formId ? await form(tx, data.formId) : null;
        return edit(tx, 'landing_pages', data.landingPageId, draft => {
          draft.formId = data.formId;
          draft.formRevision = linked?.publishedRevision ?? null;
        });
      }),
    action(8, 'set_seo', 'Set landing page SEO metadata', 'Set a title and description or null to remove the draft metadata.',
      key.extend(seoInput), detail, (tx, input) => edit(tx, 'landing_pages', input.landingPageId, draft => { draft.seo = input.seo; })),
    action(9, 'publish', 'Publish landing page', 'After approval make the current draft visible to local visitors and linkable from funnel steps.',
      key, detail, (tx, data) => publish(tx, 'landing_pages', data.landingPageId), (tx, data) => review(tx, 'landing_pages', data.landingPageId)),
    action(10, 'unpublish', 'Unpublish landing page', 'Hide a local landing page after review. Relink live funnel steps first.',
      key, detail, async (tx, data) => {
        await withdraw(tx, data.landingPageId);
        return unpublish(tx, 'landing_pages', data.landingPageId);
      }, async (tx, data) => {
        const row = await withdraw(tx, data.landingPageId);
        return reviewRecord(row, 'Unpublish landing page', 'Hide /' + row.slug + '?', 'Unpublish', 'Landing page hidden.');
      }),
  ],
};
