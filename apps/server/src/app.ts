import { randomUUID } from 'node:crypto';
import Fastify, { LogController } from 'fastify';
import { loadConfig } from './config.js';
import type { ServerConfig } from './config.js';
import { registerErrorHandlers } from './lib/errors.js';
import { createLoggerOptions } from './lib/logger.js';
import { RealtimeGateway } from './realtime/gateway.js';
import { CompatibleLanguageProvider } from './providers/llm.js';
import { CompatibleSpeechProvider } from './providers/stt.js';
import type { PipelineProviders } from './inputs/input-pipeline.js';
import { registerHealth } from './routes/health.js';
import { registerSessionRoutes } from './sessions/session.routes.js';
import { SessionService } from './sessions/session.service.js';

declare module 'fastify' {
  interface FastifyInstance {
    sessions: SessionService;
  }
}

// REST requests are small JSON contracts. WebSocket limits are separate.
const HTTP_BODY_LIMIT = 16 * 1024;

function configuredProviders(config: ServerConfig): PipelineProviders {
  const ai = config.ai;
  if (!ai) return { language: null, speech: null, media: false, vision: false };
  const { baseUrl, apiKey, timeoutMs } = ai;
  const settings = { baseUrl, apiKey, timeoutMs };
  return {
    language: new CompatibleLanguageProvider({ ...settings, model: ai.llmModel }),
    speech:
      ai.media && ai.sttModel
        ? new CompatibleSpeechProvider({ ...settings, model: ai.sttModel })
        : null,
    media: ai.media,
    vision: ai.vision,
  };
}

export function buildApp(
  config: ServerConfig = loadConfig(),
  providers = configuredProviders(config),
  sessions = new SessionService(),
) {
  const app = Fastify({
    logger: createLoggerOptions(config.logLevel),
    logController: new LogController({ disableRequestLogging: true }),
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
  app.decorate('sessions', sessions);
  const realtime = new RealtimeGateway(sessions, config.wsAllowedOrigins, providers);
  realtime.register(app);
  app.register(async (scope) => {
    registerHealth(scope);
    registerSessionRoutes(scope, sessions, config.wsAllowedOrigins, (id) =>
      realtime.viewerPaired(id),
    );
  });

  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onReady', async () => {
    sweepTimer = setInterval(() => sessions.sweep(), 30_000);
    sweepTimer.unref();
  });
  app.addHook('onClose', async () => {
    if (sweepTimer !== undefined) clearInterval(sweepTimer);
    sessions.close();
  });
  return app;
}
