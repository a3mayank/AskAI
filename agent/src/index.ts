import { createAgentProvider } from './providers/provider.factory.ts';

const message = process.argv.slice(2).join(' ').trim();
if (!message) {
  console.error('Usage: bun run agent:chat -- "Find Sarah Morgan"');
  process.exitCode = 1;
} else {
  const provider = createAgentProvider();
  const status = await provider.checkAvailability();
  if (!status.authenticated) {
    console.error(status.message);
    process.exitCode = 1;
  } else {
    for await (const event of provider.execute({ message })) {
      if (event.type === 'error') { console.error(event.message); process.exitCode = 1; }
      else console.log(JSON.stringify(event));
    }
  }
}
