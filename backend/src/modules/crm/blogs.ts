import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, reviewRecord } from './operations.ts';
import { asset, author, body, create, edit, fetchContent, futureDate, list, listing, post, publish,
  recordSchema, review, search, seoInput, start, unpublish, view } from './web-content.ts';

const action = operations('M38', 'blogs');
const key = z.strictObject({ postId: name });
const detail = recordSchema(post);
export const blogsModule: BusinessModule = {
  id: 'M38', key: 'blogs', name: 'Blogs', description: 'Draft articles, active CRM authors, editorial categories, SEO, timed and immediate local publication.',
  actions: [
    action(1, 'create', 'Create blog post', 'Start a blog article with a unique URL slug, optional body and optional media ID.',
      create.extend({ body: body.default(''), assetId: name.nullable().default(null) }), detail, async (tx, data) => {
        await asset(tx, data.assetId);
        return start(tx, 'blogs', data, { name: data.name, body: data.body, assetId: data.assetId, authorId: null, categories: [], seo: null });
      }),
    action(2, 'get', 'Get blog post', 'Read an article, author, editorial draft, live snapshot and pending publication time.', key, detail,
      async (tx, data) => view(await fetchContent(tx, 'blogs', data.postId))),
    action(3, 'search', 'Search blog posts', 'Search articles by title, slug or current visibility.', search, listing, (tx, data) => list(tx, 'blogs', data)),
    action(4, 'update', 'Update blog post', 'Change the title, plain text body or featured media. Null clears the asset.',
      key.extend({ name: name.optional(), body: body.optional(), assetId: name.nullable().optional() }), detail, async (tx, { postId, ...changes }) => {
        check(Object.keys(changes).length > 0, 'Specify the edits');
        await asset(tx, changes.assetId);
        return edit(tx, 'blogs', postId, draft => Object.assign(draft, changes));
      }),
    action(5, 'assign_author', 'Assign blog post author', 'Assign an active local CRM user as the named author.',
      key.extend({ authorId: name }), detail, async (tx, data) => {
        await author(tx, data.authorId);
        return edit(tx, 'blogs', data.postId, draft => { draft.authorId = data.authorId; });
      }),
    action(6, 'set_categories', 'Set blog post categories', 'Replace category labels in order. Use an empty list to clear them.',
      key.extend({ categories: z.array(name).max(20) }), detail, (tx, data) => edit(tx, 'blogs', data.postId, draft => {
        check(new Set(data.categories.map(value => value.toLowerCase())).size === data.categories.length, 'Duplicate category');
        draft.categories = data.categories;
      })),
    action(7, 'set_seo', 'Set post SEO metadata', 'Set a title and description for the local article or null to clear.',
      key.extend(seoInput), detail, (tx, data) => edit(tx, 'blogs', data.postId, draft => { draft.seo = data.seo; })),
    action(8, 'schedule', 'Schedule post publication', 'Approve a future timestamp including timezone offset. The snapshot becomes visible on the first request at or after that time.',
      key.extend({ publishAt: futureDate }), detail, (tx, data) => publish(tx, 'blogs', data.postId, data.publishAt),
      (tx, data) => review(tx, 'blogs', data.postId, data.publishAt)),
    action(9, 'publish', 'Publish blog post', 'Make the current article visible locally after confirmation. Replaces a pending schedule.',
      key, detail, (tx, data) => publish(tx, 'blogs', data.postId), (tx, data) => review(tx, 'blogs', data.postId)),
    action(10, 'unpublish', 'Unpublish blog post', 'After approval hide the article or cancel its future publication. Preserve the draft.',
      key, detail, (tx, data) => unpublish(tx, 'blogs', data.postId), async (tx, data) => {
        const row = await fetchContent(tx, 'blogs', data.postId);
        check(!!row.publishedAt, 'Post is already offline');
        return reviewRecord(row, 'Unpublish blog post', 'Withdraw ' + row.name + ' including any scheduled release?', 'Unpublish', 'Post offline.');
      }),
  ],
};
