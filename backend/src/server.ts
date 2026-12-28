import { createApp } from './app.ts';
import { readConfig } from './config/env.ts';

const app = createApp({ logger: true });

try {
  await app.listen(readConfig());
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().catch((error: unknown) => {
      app.log.error(error);
      process.exitCode = 1;
    });
  });
}
