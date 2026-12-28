import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { createDatabaseClient } from '../../src/database/client.ts';

export const testDatabase = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ask-ai-test-'));
  const path = join(directory, 'test.db');
  const sqlite = new DatabaseSync(path);
  const migrations = new URL('../../src/database/migrations/', import.meta.url);
  try {
    for (const entry of (await readdir(migrations, { withFileTypes: true })).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
      sqlite.exec(await readFile(new URL(`${entry.name}/migration.sql`, migrations), 'utf8'));
    }
  } finally { sqlite.close(); }
  return { directory, path, db: createDatabaseClient(`file:${path}`) };
};

