import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { loadConfig } from './config.js';
import type { ServerConfig } from './config.js';
import { registerErrorHandlers } from './lib/errors.js';
import { createLoggerOptions } from './lib/logger.js';
import { registerHealth } from './routes/health.js';

// REST requests are small JSON contracts. WebSocket limits are separate.
const HTTP_BODY_LIMIT = 16 * 1024;

export function buildApp(config: ServerConfig = loadConfig()) {
  const app = Fastify({
    logger: createLoggerOptions(config.logLevel),
    disableRequestLogging: true,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    trustProxy: false,
    bodyLimit: HTTP_BODY_LIMIT,
    requestTimeout: 15_000,
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('cache-control', 'no-store');
  });

  registerErrorHandlers(app);
  registerHealth(app);
  return app;
}
