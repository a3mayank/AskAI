import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.ts';
import { readConfig } from '../src/config/env.ts';

test('health endpoint reports backend status', async (context) => {
  const app = createApp();
  context.after(() => app.close());
  const response = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: 'ok', service: 'ask-ai-backend' });
});

test('configuration rejects invalid ports', () => {
  assert.throws(() => readConfig({ BACKEND_PORT: 'invalid' }), /BACKEND_PORT/);
  assert.deepEqual(readConfig({}), { host: '127.0.0.1', port: 3000 });
});
