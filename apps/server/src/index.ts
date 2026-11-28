import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { closeWithDeadline, registerShutdown } from './lib/shutdown.js';

let app: FastifyInstance | undefined;
let shutdownTimeoutMs = 10_000;

try {
  const config = loadConfig();
  shutdownTimeoutMs = config.shutdownTimeoutMs;
  app = buildApp(config);
  await app.listen({ host: config.host, port: config.port });
  registerShutdown(app, shutdownTimeoutMs);
} catch {
  // Raw startup errors can contain configuration values or credentials.
  if (app) {
    app.log.error({ event: 'server.start_failed' }, 'Server failed to start');
    const instance = app;
    const outcome = await closeWithDeadline(() => instance.close(), shutdownTimeoutMs);
    if (outcome !== 'closed') process.exit(1);
  } else {
    console.error('Server initialization failed. Check environment configuration.');
  }
  process.exitCode = 1;
}
