import { PrismaLibSql } from '@prisma/adapter-libsql';
import { PrismaClient } from './generated/client.ts';
import { databaseUrl } from './url.ts';

export function createDatabaseClient(url = databaseUrl()) {
  return new PrismaClient({ adapter: new PrismaLibSql({ url }) });
}
