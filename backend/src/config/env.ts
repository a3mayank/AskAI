export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.BACKEND_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('BACKEND_PORT must be an integer between 1 and 65535');
  }

  return {
    host: env.BACKEND_HOST ?? '127.0.0.1',
    port,
  };
}
