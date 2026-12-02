import {
  API_PATHS,
  PROTOCOL_VERSION,
  createSessionRequestSchema,
  pairSessionRequestSchema,
} from '@shadow-mind/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors.js';
import type { SessionService } from './session.service.js';

const WINDOW_MS = 60_000;

// Global quota bounds both accepted requests and the number of IP buckets.
// No eviction of live buckets (which could otherwise reset a client's quota).
export class RequestLimiter {
  #deadline = 0;
  #total = 0;
  readonly #clients = new Map<string, number>();

  constructor(
    private readonly perClient: number,
    private readonly global: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(client: string): number | null {
    const now = this.now();
    if (now >= this.#deadline) {
      this.#deadline = now + WINDOW_MS;
      this.#total = 0;
      this.#clients.clear();
    }
    const count = this.#clients.get(client) ?? 0;
    if (this.#total >= this.global || count >= this.perClient) {
      return Math.max(1, Math.ceil((this.#deadline - now) / 1000));
    }
    this.#total++;
    this.#clients.set(client, count + 1);
    return null;
  }
}

function guard(limiter: RequestLimiter, origins: readonly string[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const retryAfter = limiter.take(request.ip);
    if (retryAfter !== null) {
      reply.header('retry-after', String(retryAfter));
      throw new AppError('RATE_LIMITED');
    }
    // Browser Origin must agree with the exact configured allowlist. Native clients
    // may omit Origin; this is defense in depth, not credential authentication.
    const origin = request.headers.origin;
    if (origin !== undefined && (typeof origin !== 'string' || !origins.includes(origin))) {
      throw new AppError('FORBIDDEN');
    }
    // Reject simple-content requests; no cookies or permissive CORS.
    const mediaType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'application/json') throw new AppError('INVALID_MESSAGE');
  };
}

function checkVersion(body: unknown): void {
  if (
    typeof body === 'object' &&
    body !== null &&
    'version' in body &&
    body.version !== PROTOCOL_VERSION
  ) {
    throw new AppError('UNSUPPORTED_VERSION');
  }
}

export function registerSessionRoutes(
  app: FastifyInstance,
  sessions: SessionService,
  origins: readonly string[],
  viewerPaired: (sessionId: string) => void,
): void {
  const createGuard = () => guard(new RequestLimiter(10, 60), origins);
  const pairLimit = new RequestLimiter(20, 120);

  app.post(API_PATHS.sessions, { onRequest: createGuard() }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = createSessionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    return reply.code(201).send(sessions.create(parsed.data.authorizedUse));
  });

  app.post(API_PATHS.practiceSessions, { onRequest: createGuard() }, async (request, reply) => {
    const origin = request.headers.origin;
    if (!origin || !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin))
      throw new AppError('FORBIDDEN');
    checkVersion(request.body);
    const parsed = createSessionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    return reply.code(201).send(sessions.createPractice(parsed.data.authorizedUse));
  });

  app.post(API_PATHS.pair, { onRequest: guard(pairLimit, origins) }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = pairSessionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    const paired = sessions.pair(parsed.data.pairingCode);
    viewerPaired(paired.sessionId);
    return reply.code(200).send(paired);
  });
}
