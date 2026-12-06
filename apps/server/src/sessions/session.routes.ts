import {
  API_PATHS,
  PROTOCOL_VERSION,
  createPairingRequestSchema,
  createSessionRequestSchema,
  pairSessionRequestSchema,
  handoffRequestSchema,
  tokenSchema,
  personalProviderSchema,
  personalProviderTestPath,
} from '@shadow-mind/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../lib/errors.js';
import type { PersonalProvider } from '@shadow-mind/shared';
import type { PipelineProviders } from '../providers/types.js';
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
    // Native clients may omit Origin. Browser origins must match before admission.
    const origin = request.headers.origin;
    if (origin !== undefined && (typeof origin !== 'string' || !origins.includes(origin))) {
      throw new AppError('FORBIDDEN');
    }
    const retryAfter = limiter.take(request.ip);
    if (retryAfter !== null) {
      reply.header('retry-after', String(retryAfter));
      throw new AppError('RATE_LIMITED');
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
  endSession: (token: string) => void,
  pairLimit = new RequestLimiter(5, 30),
  personalProviders?: (settings: PersonalProvider) => PipelineProviders,
): void {
  const createGuard = () => guard(new RequestLimiter(10, 60), origins);

  app.post(API_PATHS.sessions, { onRequest: createGuard() }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = createPairingRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    const personal = parsed.data.personalProvider;
    if (personal && (!request.headers.origin?.startsWith('chrome-extension://') || !personalProviders))
      throw new AppError('FORBIDDEN');
    return reply.code(201).send(sessions.create(personal && personalProviders?.(personal)));
  });

  // Synthetic capability probes only. No global credential writes or arbitrary endpoints.
  app.post(personalProviderTestPath, { bodyLimit: 12_000, onRequest: guard(new RequestLimiter(6, 24), origins) }, async (request) => {
    if (!request.headers.origin?.startsWith('chrome-extension://') || !personalProviders)
      throw new AppError('FORBIDDEN');
    const parsed = personalProviderSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    const bundle = personalProviders(parsed.data);
    await bundle.validateCapability?.('language');
    if (bundle.speech) await bundle.validateCapability?.('audio');
    if (bundle.vision) await bundle.validateCapability?.('vision');
    return { ok: true };

  });

  app.post(
    API_PATHS.endSession,
    { onRequest: guard(new RequestLimiter(30, 180), origins) },
    async (request, reply) => {
      const token = tokenSchema.safeParse(request.headers.authorization?.slice(7));
      if (!request.headers.authorization?.startsWith('Bearer ') || !token.success)
        throw new AppError('UNAUTHENTICATED');
      endSession(token.data);
      return reply.code(204).send();
    },
  );

  app.post(API_PATHS.practiceSessions, { onRequest: createGuard() }, async (request, reply) => {
    const origin = request.headers.origin;
    if (!origin || !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin))
      throw new AppError('FORBIDDEN');
    checkVersion(request.body);
    const parsed = createSessionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('INVALID_MESSAGE');
    return reply.code(201).send(sessions.createPractice(parsed.data.authorizedUse));
  });

  app.post(API_PATHS.handoff, { onRequest: guard(pairLimit, origins) }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = handoffRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('PAIRING_UNAVAILABLE');
    const paired = sessions.redeemHandoff(parsed.data.code);
    viewerPaired(paired.sessionId);
    return reply.send(paired);
  });

  app.post(API_PATHS.join, { onRequest: guard(pairLimit, origins) }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = handoffRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('PAIRING_UNAVAILABLE');
    const joined = sessions.joinInvitation(parsed.data.code);
    viewerPaired(joined.sessionId);
    return reply.send(joined);
  });

  app.post(API_PATHS.pair, { onRequest: guard(pairLimit, origins) }, async (request, reply) => {
    checkVersion(request.body);
    const parsed = pairSessionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw new AppError('PAIRING_UNAVAILABLE');
    const paired = sessions.pair(parsed.data.pairingCode);
    viewerPaired(paired.sessionId);
    return reply.code(200).send(paired);
  });
}
