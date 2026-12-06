import { createHash, timingSafeEqual } from 'node:crypto';
import {
  aiSettingsCommandSchema,
  aiSettingsFailureSchema,
  aiSettingsPaths,
} from '@shadow-mind/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerConfig } from '../config.js';
import { AppError } from '../lib/errors.js';
import { providerFailure } from '../providers/provider-failure.js';
import { RequestLimiter } from '../sessions/session.routes.js';
import type { SessionService } from '../sessions/session.service.js';
import { SettingsError } from './ai-settings.js';
import type { AiConfiguration } from './ai-settings.js';

function digest(value: string) {
  return createHash('sha256').update(value).digest();
}

export function registerSettingsRoutes(
  app: FastifyInstance,
  config: ServerConfig,
  ai: AiConfiguration,
  sessions: SessionService,
  authorizeDashboard?: (token: string) => void,
) {
  const limiter = new RequestLimiter(40, 120);
  const changes = new RequestLimiter(8, 20);
  const adminDigest = config.managed?.admin ? digest(config.managed.admin) : null;
  const origins = new Set(
    config.wsAllowedOrigins.filter((origin) => origin.startsWith('chrome-extension://')),
  );
  const dashboardOrigins = new Set(
    config.wsAllowedOrigins.filter((origin) => !origins.has(origin)),
  );

  function originGuard(request: FastifyRequest, reply: FastifyReply) {
    const origin = request.headers.origin;
    if (!origin) throw new AppError('FORBIDDEN');
    if (!origins.has(origin)) {
      const token = request.headers['x-shadow-mind-dashboard'];
      if (
        !authorizeDashboard ||
        !dashboardOrigins.has(origin) ||
        typeof token !== 'string' ||
        !/^[a-f0-9]{64}$/.test(token)
      )
        throw new AppError('FORBIDDEN');
      authorizeDashboard(token);
    }
    const wait = limiter.take(request.ip);
    if (wait) {
      reply.header('retry-after', String(wait));
      throw new AppError('RATE_LIMITED');
    }
    if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
      throw new AppError('INVALID_MESSAGE');
  }

  function adminGuard(request: FastifyRequest, reply: FastifyReply) {
    originGuard(request, reply);
    if (!adminDigest) throw new AppError('FORBIDDEN');
    const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43,128})$/)?.[1];
    if (!token || !timingSafeEqual(adminDigest, digest(token)))
      throw new AppError('UNAUTHENTICATED');
  }

  app.post(
    aiSettingsPaths.capabilities,
    { onRequest: async (request, reply) => originGuard(request, reply) },
    () => ai.capabilities(),
  );
  app.post(
    aiSettingsPaths.settings,
    { onRequest: async (request, reply) => adminGuard(request, reply) },
    () => ai.snapshot(),
  );
  app.post(
    aiSettingsPaths.change,
    { onRequest: async (request, reply) => adminGuard(request, reply) },
    async (request, reply) => {
      const wait = changes.take(request.ip);
      if (wait) {
        reply.header('retry-after', String(wait));
        throw new AppError('RATE_LIMITED');
      }
      const command = aiSettingsCommandSchema.safeParse(request.body);
      if (!command.success) throw new AppError('INVALID_MESSAGE');
      const controller = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) controller.abort();
      };
      reply.raw.once('close', onClose);
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]);
      try {
        return await ai.change(command.data, signal, () => {
          sessions.sweep();
          return sessions.size === 0;
        });
      } catch (error) {
        if (error instanceof SettingsError)
          return reply
            .code(error.reason === 'busy' || error.reason === 'conflict' ? 409 : 422)
            .send(aiSettingsFailureSchema.parse({ reason: error.reason }));
        if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError'))
          return reply.code(504).send(aiSettingsFailureSchema.parse({ reason: 'timeout' }));
        if (error instanceof AppError && error.code === 'INVALID_MESSAGE') throw error;
        const reason = providerFailure(error);
        const code = reason === 'rate-limit' ? 429 : reason === 'provider-unavailable' ? 503 : 422;
        return reply.code(code).send(aiSettingsFailureSchema.parse({ reason }));
      } finally {
        reply.raw.off('close', onClose);
      }
    },
  );
}
