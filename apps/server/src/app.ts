import { providerIdentity } from './history/usage.js';
import { join } from 'node:path';
import { Archive } from './history/archive.js';
import { registerHistoryRoutes } from './history/routes.js';
import { routeLanguage } from './history/routing.js';
import { AiConfiguration } from './settings/ai-settings.js';
import { KnowledgeLibrary } from './knowledge/library.js';
import { registerKnowledgeRoutes } from './knowledge/routes.js';
import { personalProviders } from './settings/personal-provider.js';
import { registerSettingsRoutes } from './settings/settings-routes.js';
import { randomUUID } from 'node:crypto';
import Fastify, { LogController } from 'fastify';
import { loadConfig } from './config.js';
import type { ServerConfig } from './config.js';
import { registerErrorHandlers } from './lib/errors.js';
import { createLoggerOptions } from './lib/logger.js';
import { RealtimeGateway } from './realtime/gateway.js';
import { CompatibleLanguageProvider } from './providers/llm.js';
import { CompatibleSpeechProvider } from './providers/stt.js';
import { protectCapabilities } from './providers/capability-check.js';
import { languageFallback, speechFallback } from './providers/fallback.js';
import type { PipelineProviders } from './inputs/input-pipeline.js';
import { registerHealth } from './routes/health.js';
import { registerSessionRoutes } from './sessions/session.routes.js';
import type { RequestLimiter } from './sessions/session.routes.js';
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
  if (!ai)
    return {
      language: null,
      speech: null,
      media: false,
      vision: false,
      configurationIssue: config.aiPolicy.enabled ? 'missing-configuration' : 'disabled-capability',
    };
  const { baseUrl, apiKey, timeoutMs } = ai;
  const settings = { baseUrl, apiKey, timeoutMs };
  const language = new CompatibleLanguageProvider({ ...settings, model: ai.llmModel });
  const speech =
    ai.media && ai.sttModel
      ? new CompatibleSpeechProvider({ ...settings, model: ai.sttModel })
      : null;
  const fallback = ai.fallback;
  const text = fallback?.llmModel
    ? languageFallback(
        language,
        new CompatibleLanguageProvider({ ...fallback, timeoutMs, model: fallback.llmModel }),
        timeoutMs,
      )
    : language;
  const routed = routeLanguage(
    text,
    ai.routing
      ? {
          provider: new CompatibleLanguageProvider({ ...settings, model: ai.routing.model }),
          maxInputCharacters: ai.routing.maxInputCharacters,
          capabilities: { text: true, streaming: true },
        }
      : undefined,
    timeoutMs,
    ai.routing
      ? { provider: providerIdentity(baseUrl), primary: ai.llmModel, alternative: ai.routing.model }
      : undefined,
  );
  const transcription =
    speech && fallback?.sttModel
      ? speechFallback(
          speech,
          new CompatibleSpeechProvider({ ...fallback, timeoutMs, model: fallback.sttModel }),
          timeoutMs,
        )
      : speech;
  const image = ai.vision
    ? ai.visionModel === ai.llmModel
      ? language
      : new CompatibleLanguageProvider({ ...settings, model: ai.visionModel })
    : null;
  return protectCapabilities({
    language: image
      ? {
          stream: (input, signal) =>
            (input.image || input.images?.length ? image : routed).stream(input, signal),
        }
      : routed,
    liveLanguage: routed,
    speech: transcription,
    image,
    media: ai.media,
    vision: ai.vision,
    live: ai.live,
  });
}

export function buildApp(
  config: ServerConfig = loadConfig(),
  providers = configuredProviders(config),
  sessions = new SessionService(),
  pairLimit?: RequestLimiter,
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
  const ai = new AiConfiguration(config, providers, undefined, configuredProviders);
  const knowledge = new KnowledgeLibrary(config.knowledgeDirectory);
  const archive = new Archive(join(config.knowledgeDirectory, 'history'), () =>
    app.log.warn({ event: 'history.storage_unavailable' }, 'History storage operation failed'),
  );

  sessions.configureProviders(() => ai.current);
  const emptyMetrics = () => ({
    jobs: 0,
    failures: 0,
    answersStarted: 0,
    firstTextMsTotal: 0,
    workMsTotal: 0,
    stt: { calls: 0, failures: 0, workMs: 0 },
    vision: { calls: 0, failures: 0, workMs: 0 },
  });
  let metrics = emptyMetrics();
  const reportMetrics = () => {
    if (!metrics.jobs && !metrics.stt.calls && !metrics.vision.calls) return;
    const { jobs, failures, answersStarted, firstTextMsTotal, workMsTotal } = metrics;
    app.log.info(
      {
        event: 'live.processing',
        jobs,
        failures,
        answersStarted,
        meanWorkMs: jobs ? Math.round(workMsTotal / jobs) : null,
        stt: metrics.stt,
        vision: metrics.vision,
        meanFirstTextAfterInputMs: answersStarted
          ? Math.round(firstTextMsTotal / answersStarted)
          : null,
      },
      'Live processing metrics',
    );
    metrics = emptyMetrics();
  };
  const realtime = new RealtimeGateway(
    sessions,
    config.wsAllowedOrigins,
    providers,
    (measurement) => {
      if (measurement.stage) {
        const stage = metrics[measurement.stage];
        stage.calls++;
        stage.failures += Number(measurement.failed);
        stage.workMs += Math.round(measurement.workMs);
        return;
      }
      metrics.jobs++;
      metrics.failures += Number(measurement.failed);
      metrics.workMsTotal += measurement.workMs;
      if (measurement.firstTextMs !== null) {
        metrics.answersStarted++;
        metrics.firstTextMsTotal += Math.max(0, measurement.firstTextMs);
      }
    },
    knowledge,
    archive,
  );
  realtime.register(app);
  app.register(async (scope) => {
    registerHealth(scope);
    registerSettingsRoutes(scope, config, ai, sessions, (token) => {
      archive.authorized(token, 'ai');
    });
    registerKnowledgeRoutes(
      scope,
      config.wsAllowedOrigins,
      knowledge,
      (token) => archive.authorized(token, 'context').credential,
    );
    registerHistoryRoutes(
      scope,
      config.wsAllowedOrigins,
      archive,
      () => ai.current.liveLanguage ?? ai.current.language,
      knowledge,
      () => ai.current.speech,
    );
    registerSessionRoutes(
      scope,
      sessions,
      config.wsAllowedOrigins,
      (id) => realtime.viewerPaired(id),
      (token) => realtime.endSession(token),
      pairLimit,
      (settings) => personalProviders(config, settings),
    );
  });

  let sweepTimer: ReturnType<typeof setInterval> | undefined;
  let metricsTimer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onReady', async () => {
    sweepTimer = setInterval(() => sessions.sweep(), 30_000);
    sweepTimer.unref();
    metricsTimer = setInterval(reportMetrics, 60_000);
    metricsTimer.unref();
  });
  app.addHook('onClose', async () => {
    if (sweepTimer !== undefined) clearInterval(sweepTimer);
    if (metricsTimer !== undefined) clearInterval(metricsTimer);
    reportMetrics();
    archive.close();
    await knowledge.close();
    sessions.close();
  });
  return app;
}
