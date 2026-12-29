import dns from 'node:dns';
import { createApp } from './app/createApp.js';
import { loadConfig } from './config/env.js';

dns.setDefaultResultOrder('ipv4first');

async function main(): Promise<void> {
  const config = loadConfig();
  const app = await createApp({ config });

  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
}

void main();
