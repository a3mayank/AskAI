import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readChat } from '../../benchmarks/stream.ts';

test('chat benchmark measures frames across partial UTF-8 and rejects a truncated stream', async () => {
  const bytes = new TextEncoder().encode('data: {"text":"✓"}\n\ndata: {"type":"done"}\n\n');
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  const events: unknown[] = [];
  await readChat(new Response(stream), event => events.push(event));
  assert.deepEqual(events, [{ text: '✓' }, { type: 'done' }]);
  await assert.rejects(readChat(new Response('data: {'), () => {}), /Incomplete/);
});
