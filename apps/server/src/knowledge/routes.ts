import {
  knowledgeCommandSchema,
  knowledgeCredentialSchema,
  knowledgePath,
  companionContextPath,
  maxKnowledgeDocumentBytes,
} from '@shadow-mind/shared';
import type { FastifyInstance } from 'fastify';
import { AppError } from '../lib/errors.js';
import { RequestLimiter } from '../sessions/session.routes.js';
import type { KnowledgeLibrary } from './library.js';

export function registerKnowledgeRoutes(
  app: FastifyInstance,
  origins: readonly string[],
  library: KnowledgeLibrary,
  companionCredential?: (token: string) => string,
) {
  const allowed = new Set(origins);
  const limiter = new RequestLimiter(90, 120);
  const register = (path: string, browser: boolean, resolve: (token: string) => string) =>
    app.post(
      path,
      {
        bodyLimit: Math.ceil((maxKnowledgeDocumentBytes * 4) / 3) + 4096,
        onRequest: async (request, reply) => {
          const origin = request.headers.origin;
          if (
            !origin ||
            !allowed.has(origin) ||
            origin.startsWith('chrome-extension://') === browser
          )
            throw new AppError('FORBIDDEN');
          const wait = limiter.take(request.ip);
          if (wait !== null) {
            reply.header('retry-after', String(wait));
            throw new AppError('RATE_LIMITED');
          }
          if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
            throw new AppError('INVALID_MESSAGE');
          const token = request.headers.authorization?.slice(7);
          if (
            !request.headers.authorization?.startsWith('Bearer ') ||
            !knowledgeCredentialSchema.safeParse(token).success
          )
            throw new AppError('UNAUTHENTICATED');
          if (browser) resolve(token!);
        },
      },
      (request) => {
        const command = knowledgeCommandSchema.safeParse(request.body);
        if (!command.success) throw new AppError('INVALID_MESSAGE');
        const token = resolve(request.headers.authorization!.slice(7));
        return command.data.type === 'catalog'
          ? library.catalog(token)
          : library.request(token, command.data);
      },
    );
  register(knowledgePath, false, (token) => token);
  if (companionCredential) register(companionContextPath, true, companionCredential);
}
