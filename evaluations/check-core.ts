import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createApp } from '../backend/src/app.ts';
import { createActionRegistry } from '../backend/src/registry/index.ts';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import { discoveryCases } from './scenarios/core.ts';

const { directory, db } = await testDatabase();
const registry = createActionRegistry();
const app = createApp({ db, registry });
const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
const actions = registry.search('', 500);
const modules = registry.listModules();
const checks: { id: string; passed: boolean; issue?: string }[] = [];
async function verify(id: string, run: () => Promise<void>) {
  try {
    await run();
    checks.push({ id, passed: true });
  } catch (cause) {
    const issue = cause instanceof Error ? cause.message : String(cause);
    checks.push({ id, passed: false, issue });
    console.error(id, issue.slice(0, 200));
  }
}
const post = (key: string, input: unknown) => app.inject({ method: 'POST', url: '/actions/' + key + '/execute', payload: { input } });
try {
  await app.ready();
  await verify('catalog', async () => {
    assert.equal(modules.length, 50);
    assert.equal(actions.length, modules.length * 10);
    assert.equal(new Set(actions.map(a => a.id)).size, actions.length);
    assert.equal(new Set(actions.map(a => a.key)).size, actions.length);
    assert.deepEqual((await app.inject('/modules')).json(), modules);
    assert.equal((await app.inject('/actions/not_a_real_action')).statusCode, 404);
    assert.equal((await post('not_a_real_action', {})).statusCode, 404);
  });
  for (const module of modules) {
    const items = actions.filter(item => item.key.startsWith(module.key + '.'));
    await verify(module.id + ' catalog', async () => {
      assert.equal(items.length, 10);
      assert.equal(module.actionCount, 10);
      assert.deepEqual(items.map(item => item.id).sort(), Array.from({ length: 10 }, (_, i) => module.id + '.A' + String(i + 1).padStart(2, '0')));
    });
    for (const item of items) {
      await verify(item.key, async () => {
        assert.equal(registry.get(item.key), registry.get(item.id));
        const metadata = (await app.inject('/actions/' + item.key)).json();
        assert.equal(metadata.id, item.id);
        assert.ok(metadata.inputSchema && metadata.outputSchema && metadata.description && metadata.name);
        assert.equal(typeof registry.get(item.key).execute, 'function');
        assert.equal(!!registry.get(item.key).preview, metadata.risk === 'confirmation_required');
        const reply = await post(item.key, null);
        assert.equal(reply.statusCode, 400);
        assert.equal(reply.json().code, 'INVALID_INPUT');
      });
    }
    await verify(module.id + ' read', async () => {
      const item = items.find(a => a.risk === 'read' && (['search', 'list', 'requests'].includes(a.key.split('.')[1]!) || ['availability.get','communities.get'].includes(a.key)));
      assert.ok(item);
      const response = await post(item.key, {});
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(response.json().actionKey, item.key);
      assert.ok(Object.values(response.json().result).some(Array.isArray), 'Expected a record collection');
    });
  }
  await verify('contact lifecycle', async () => {
    const input = { firstName: 'Alex', lastName: 'Lane', email: 'alex@example.test' };
    const created = await post('contacts.create', input);
    assert.equal(created.statusCode, 200, created.body);
    const contactId = created.json().result.id;
    const search = await post('contacts.search', { query: 'Alex Lane' });
    assert.equal(search.json().result.contacts[0].id, contactId);
    assert.equal((await post('contacts.update', { contactId, phone: '+12025550121' })).statusCode, 200);
    assert.equal((await post('contacts.archive', { contactId })).statusCode, 409);
    const saved = await db.contact.findUniqueOrThrow({ where: { id: contactId } });
    assert.equal(saved.phone, '+12025550121');
    assert.equal(saved.archivedAt, null);
    assert.equal(await db.contact.count(), 1);
  });
  const cases = discoveryCases.map(({ query, expected, context = '' }) => {
    for (const key of expected) registry.get(key);
    const actions = registry.candidates(query, context).actions.map(item => item.key);
    const missing = expected.filter(key => !actions.includes(key));
    return { query, context, expected, actions, missing };
  });
  const hits = cases.filter(item => !item.missing.length).length;
  const failed = checks.filter(c => !c.passed).length;
  const report = { scope: 'Offline catalog, HTTP contracts, one read per module and first-pass schema retrieval. No model invoked.',
    modules: modules.length, actions: actions.length, checks, failed, discovery: { hits, total: cases.length, cases } };
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('core.json', folder), JSON.stringify(report, null, 2) + '\n');
  console.log('Catalog:', modules.length, 'modules /', actions.length, 'actions');
  console.log('Offline checks:', checks.length - failed, '/', checks.length);
  console.log('All expected actions in first candidate set:', hits, '/', cases.length);
  for (const item of cases.filter(c => c.missing.length)) console.warn('Candidate miss:', item.missing.join(', '), 'for', item.query);
  assert.ok(cases.length > 0);
  if (failed || hits / cases.length < 0.9) process.exitCode = 1;
} finally {
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
