import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, reviewRecord } from './operations.ts';
import { asset, create, edit, fetchContent, list, listing, partInput, publish, recordSchema, review, search, seoInput, site, start, unpublish, view } from './web-content.ts';

const action = operations('M35', 'websites');
const key = z.strictObject({ websiteId: name });
const detail = recordSchema(site);
export const websitesModule: BusinessModule = {
  id: 'M35', key: 'websites', name: 'Websites', description: 'Local site drafts, individual pages, home, navigation, SEO defaults and published snapshots.',
  actions: [
    action(1, 'create', 'Create website', 'Initialize an empty local site using a unique lowercase slug.', create, detail,
      async (tx, data) => {
        return start(tx, 'websites', data, { name: data.name, pages: [], navigation: [], homeId: null, seo: null });
      }),
    action(2, 'get', 'Get website settings', 'Read draft and published site pages, home page ID and navigation.', key, detail,
      async (tx, data) => view(await fetchContent(tx, 'websites', data.websiteId))),
    action(3, 'list', 'List websites', 'Browse local websites by name, slug and visibility.', search, listing, (tx, data) => list(tx, 'websites', data)),
    action(4, 'rename', 'Rename website', 'Rename the draft without changing the public URL.', key.extend({ name }), detail,
      (tx, data) => edit(tx, 'websites', data.websiteId, draft => { draft.name = data.name; })),
    action(5, 'add_page', 'Add website page', 'Append a page with plain text and optional media ID. First page becomes home and each page starts in navigation.',
      key.extend({ page: partInput }), detail, async (tx, data) => {
        await asset(tx, data.page.assetId);
        return edit(tx, 'websites', data.websiteId, draft => {
          check(!draft.pages.some(p => p.name === data.page.name), 'Choose a distinct page name');
          const id = randomUUID();
          draft.pages.push({ ...data.page, id });
          draft.navigation.push(id);
          draft.homeId ??= id;
        });
      }),
    action(6, 'set_home', 'Set website home page', 'Select a page of this site as the initial local route.',
      key.extend({ pageId: name }), detail, (tx, data) => edit(tx, 'websites', data.websiteId, draft => {
        check(draft.pages.some(p => p.id === data.pageId), 'Choose a page of this website');
        draft.homeId = data.pageId;
      })),
    action(7, 'set_navigation', 'Update site navigation', 'Replace menu links with an ordered subset of unique page IDs.',
      key.extend({ pageIds: z.array(name).max(40) }), detail, (tx, data) => edit(tx, 'websites', data.websiteId, draft => {
        check(new Set(data.pageIds).size === data.pageIds.length && data.pageIds.every(id => draft.pages.some(p => p.id === id)),
          'Use unique page IDs belonging to this site');
        draft.navigation = data.pageIds;
      })),
    action(8, 'set_seo', 'Set site SEO defaults', 'Set the site title and meta description or null to clear.',
      key.extend(seoInput), detail, (tx, data) => edit(tx, 'websites', data.websiteId, draft => { draft.seo = data.seo; })),
    action(9, 'publish', 'Publish website', 'Publish the current local site revision with approval. No external deployment.',
      key, detail, (tx, data) => publish(tx, 'websites', data.websiteId), (tx, data) => review(tx, 'websites', data.websiteId)),
    action(10, 'unpublish', 'Unpublish website', 'Withdraw all pages from the visitor route, keeping the local draft.',
      key, detail, (tx, data) => unpublish(tx, 'websites', data.websiteId),
      async (tx, data) => {
        const row = await fetchContent(tx, 'websites', data.websiteId);
        check(!!row.publishedAt, 'Already offline');
        return reviewRecord(row, 'Unpublish site', 'Hide /' + row.slug + ' and all pages?', 'Unpublish', 'Website hidden.');
      }),
  ],
};
