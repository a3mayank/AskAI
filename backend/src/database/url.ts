import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const backendDirectory = fileURLToPath(new URL('../../', import.meta.url));

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL ?? 'file:src/database/ask-ai.db';
  if (!url.startsWith('file:') || url.length === 5) {
    throw new Error('DATABASE_URL must be a SQLite file: URL');
  }
  return `file:${resolve(backendDirectory, url.slice(5))}`;
}
