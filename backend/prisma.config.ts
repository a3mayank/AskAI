import { defineConfig } from 'prisma/config';
import { databaseUrl } from './src/database/url.ts';

export default defineConfig({
  schema: 'src/database/schema/schema.prisma',
  migrations: { path: 'src/database/migrations' },
  datasource: { url: databaseUrl() },
});
