import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createActionRegistry } from '../backend/src/registry/index.ts';
import { examples } from './scenarios/workflows.ts';
import { discoveryCases } from './scenarios/core.ts';

const registry = createActionRegistry();
const modules = registry.listModules().map(module => ({
  ...module,
  actions: registry.search('', 10000).filter(item => item.key.startsWith(module.key + '.')).map(item => {
    const { inputSchema, outputSchema } = registry.get(item.id);
    return { ...item, inputSchema, outputSchema };
  }),
}));
assert.ok(modules.every(module => module.actions.length === 10));
assert.equal(new Set(examples.map(item => item.id)).size, examples.length);
const scenarios = examples.map(({ id, group, prompts, actions, allowedAttempts, answer }) => {
  for (const key of [...actions, ...allowedAttempts ?? []]) registry.get(key);
  return { id, group, prompts, actions, allowedAttempts, answerPattern: answer.source, flags: answer.flags };
});
const folder = new URL('../docs/generated/', import.meta.url);
await mkdir(folder, { recursive: true });
for (const [name, data] of Object.entries({ catalog: modules, workflows: scenarios, discovery: discoveryCases })) {
  await writeFile(new URL(name + '.json', folder), JSON.stringify(data, null, 2) + '\n');
}
console.log(modules.length, 'modules,', scenarios.length, 'workflow cases,', discoveryCases.length, 'discovery probes');
