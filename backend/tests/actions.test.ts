import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { createApp } from '../src/app.ts';
import { defineAction } from '../src/registry/action.ts';
import { ActionRegistry } from '../src/registry/action-registry.ts';

function fixture() {
  const registry = new ActionRegistry();
  let executions = 0;
  const read = defineAction({
    id: 'M99.A01', key: 'fixture.echo', name: 'Echo text', description: 'Return supplied text', risk: 'read',
    input: z.strictObject({ text: z.string().min(1) }), output: z.object({ text: z.string() }),
    async handler(input) { executions++; return input; },
  });
  const restricted = defineAction({
    id: 'M99.A02', key: 'fixture.remove', name: 'Remove item', description: 'Remove an item', risk: 'confirmation_required',
    input: z.strictObject({}), output: z.object({ removed: z.boolean() }),
    async handler() { executions++; return { removed: true }; },
  });
  const module = { id: 'M99', key: 'fixture', name: 'Fixture', description: 'Test module', actions: [read, restricted] };
  registry.register(module);
  return { registry, module, executions: () => executions };
}

test('register, search, describe and execute an action via HTTP', async (context) => {
  const { registry, module, executions } = fixture();
  assert.throws(() => registry.register(module), /duplicate module/);
  const app = createApp({ registry });
  context.after(() => app.close());
  const modules = await app.inject('/modules');
  assert.equal(modules.json()[0].actionCount, 2);
  const search = await app.inject('/actions?q=echo');
  assert.deepEqual(search.json().map((action: { id: string }) => action.id), ['M99.A01']);
  const candidates = await app.inject({ method: 'POST', url: '/actions/candidates', payload: { query: 'echo', context: '' } });
  assert.equal(candidates.json().catalogSize, 2);
  assert.equal(candidates.json().actions[0].inputSchema.properties.text.type, 'string');
  assert.equal(candidates.json().actions[0].outputSchema, undefined);
  assert.equal(candidates.json().actions[1].risk, 'confirmation_required');
  const detail = await app.inject('/actions/M99.A01');
  assert.equal(detail.json().inputSchema.properties.text.type, 'string');
  assert.equal(detail.json().outputSchema.properties.text.type, 'string');
  const result = await app.inject({ method: 'POST', url: '/actions/fixture.echo/execute', payload: { input: { text: 'hello' } } });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.json().result, { text: 'hello' });
  assert.equal(executions(), 1);
});

test('invalid inputs and missing confirmation prevent execution', async (context) => {
  const { registry, executions } = fixture();
  const app = createApp({ registry });
  context.after(() => app.close());
  const invalid = await app.inject({ method: 'POST', url: '/actions/M99.A01/execute', payload: { input: { text: 123 } } });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.json().code, 'INVALID_INPUT');
  const restricted = await app.inject({ method: 'POST', url: '/actions/M99.A02/execute', payload: { input: {} } });
  assert.equal(restricted.statusCode, 409);
  assert.equal(restricted.json().code, 'CONFIRMATION_REQUIRED');
  const bypass = await app.inject({ method: 'POST', url: '/actions/M99.A02/execute', payload: { input: {}, confirmed: true } });
  assert.equal(bypass.statusCode, 400);
  assert.equal((await app.inject('/actions/unknown')).statusCode, 404);
  assert.equal(executions(), 0);
});

test('invalid handler outputs are reported as execution failures', async (context) => {
  const registry = new ActionRegistry();
  registry.register({ id: 'M99', key: 'fixture', name: 'Fixture', description: 'Test module', actions: [defineAction({
    id: 'M99.A01', key: 'fixture.bad', name: 'Bad output', description: 'Invalid result', risk: 'read',
    input: z.object({}), output: z.object({ value: z.string().min(1) }),
    async handler() { return { value: '' }; },
  })] });
  const app = createApp({ registry });
  context.after(() => app.close());
  const response = await app.inject({ method: 'POST', url: '/actions/M99.A01/execute', payload: { input: {} } });
  assert.equal(response.statusCode, 500);
  assert.equal(response.json().code, 'INVALID_OUTPUT');
});
