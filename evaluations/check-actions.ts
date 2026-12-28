import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createActionRegistry } from '../backend/src/registry/index.ts';

const directory = await mkdtemp(join(tmpdir(), 'askai-actions-'));
try {
  const tests = (await readdir(new URL('../backend/tests/', import.meta.url))).filter(name => name.endsWith('.test.ts'));
  const run = spawnSync(process.execPath, ['--import', '../evaluations/coverage.ts', '--test', ...tests.map(name => 'tests/' + name)], {
    cwd: new URL('../backend/', import.meta.url), env: { ...process.env, ACTION_REPORT: directory }, stdio: 'inherit',
  });
  if (run.error) throw run.error;
  const hits = new Set<string>();
  for (const file of await readdir(directory)) {
    for (const key of (await readFile(join(directory, file), 'utf8')).split('\n')) hits.add(key);
  }
  const catalog = createActionRegistry().search('', 500).map(a => a.key);
  const missing = catalog.filter(key => !hits.has(key));
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  const report = { testsPassed: run.status === 0, total: catalog.length, successful: catalog.filter(key => hits.has(key)), missing };
  await writeFile(new URL('actions.json', folder), JSON.stringify(report, null, 2) + '\n');
  console.log('Successful handlers:', report.successful.length, '/', catalog.length, missing);
  if (run.status !== 0 || missing.length || !catalog.length) process.exitCode = 1;
} finally {
  await rm(directory, { recursive: true, force: true });
}
