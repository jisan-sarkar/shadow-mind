import type { PipelineProviders } from '../providers/types.js';
import { randomUUID } from 'node:crypto';
import { LIMITS } from '@shadow-mind/shared';
import type {
  CaptureState,
  CreateSessionResponse,
  PairSessionResponse,
  Role,
  SessionSnapshot,
  ViewerSessionResponse,
} from '@shadow-mind/shared';
import { createToken, tokenDigest } from '../auth/tokens.js';
import { AppError } from '../lib/errors.js';
import { PairingCodes } from './pairing.js';
import { SessionStore } from './session.store.js';

export type AuthenticatedSession = Readonly<{ sessionId: string; role: Role; invited?: true }>;

type Options = { now?: () => number; capacity?: number };

export class SessionService {
  readonly #store: SessionStore;
  readonly #codes = new PairingCodes();
  readonly #now: () => number;
  #closed = false;
  #providerFactory?: () => PipelineProviders;

  constructor(options: Options = {}) {
    this.#store = new SessionStore(options.capacity);
    this.#now = options.now ?? Date.now;
  }

  configureProviders(factory: () => PipelineProviders): void {
    if (this.#providerFactory) throw new Error('Session provider factory is already configured');
    this.#providerFactory = factory;
  }

  providers(id: string) {
    return this.#store.providers(id, this.#now());
  }

  get size(): number {
    return this.#store.size;
  }

  create(personal?: PipelineProviders): CreateSessionResponse {
    this.#ensureOpen();
    const now = this.#now();
    this.#store.sweep(now);
    const sessionId = randomUUID();
    const providers = personal ?? this.#providerFactory?.();
    const expiresAt = now + LIMITS.sessionTtlMs;
    const pairingExpiresAt = Math.min(now + LIMITS.pairingTtlMs, expiresAt);
    const token = this.#uniqueToken();
    const invitation = this.#uniqueToken(token.digest);
    for (let attempt = 0; attempt < 8; attempt++) {
      const pairingCode = this.#codes.create();
      const digest = this.#codes.digest(pairingCode);
      if (digest === null || !this.#store.canIssuePairing(digest)) continue;
      this.#store.insert({
        ...(providers && { providers }),
        snapshot: {
          sessionId,
          revision: 0,
          expiresAt,
          captureState: 'idle',
          transcripts: [],
          answers: [],
        },
        captureDigest: token.digest,
        invitationDigest: invitation.digest,
        viewerDigest: null,
        pairing: { digest, expiresAt: pairingExpiresAt },
        ownerAuthDeadline: pairingExpiresAt,
      });
      return {
        sessionId,
        role: 'capture',
        token: token.raw,
        pairingCode,
        pairingExpiresAt,
        invitationCode: invitation.raw,
        expiresAt,
      };
    }
    throw new AppError('INTERNAL_ERROR');
  }

  pair(code: unknown): PairSessionResponse {
    this.#ensureOpen();
    const now = this.#now();
    this.#store.sweep(now);
    const digest = this.#codes.digest(code);
    if (digest === null || !this.#store.hasPairing(digest))
      throw new AppError('PAIRING_UNAVAILABLE');
    const token = this.#uniqueToken();
    const snapshot = this.#store.consumePairing(digest, token.digest, now);
    if (!snapshot) throw new AppError('PAIRING_UNAVAILABLE');
    return {
      sessionId: snapshot.sessionId,
      role: 'viewer',
      token: token.raw,
      expiresAt: snapshot.expiresAt,
    };
  }

  // Invitation validation is deliberately separate from credential authentication.
  // Joining issues a separately scoped viewer credential.
  resolveInvitation(code: unknown): SessionSnapshot {
    this.#ensureOpen();
    const digest = tokenDigest(code);
    const snapshot = digest && this.#store.resolveInvitation(digest, this.#now());
    if (!snapshot) throw new AppError('PAIRING_UNAVAILABLE');
    return snapshot;
  }

  joinInvitation(code: unknown): PairSessionResponse {
    this.#ensureOpen();
    const digest = tokenDigest(code);
    if (!digest) throw new AppError('PAIRING_UNAVAILABLE');
    const token = this.#uniqueToken();
    const snapshot = this.#store.consumeInvitation(digest, token.digest, this.#now());
    if (!snapshot) throw new AppError('PAIRING_UNAVAILABLE');
    return {
      sessionId: snapshot.sessionId,
      role: 'viewer',
      token: token.raw,
      expiresAt: snapshot.expiresAt,
    };
  }

  issueHandoff(id: string): string {
    const code = createToken();
    const digest = tokenDigest(code);
    if (digest === null || !this.#store.issueHandoff(id, digest, this.#now()))
      throw new AppError('INVALID_STATE');
    return code;
  }

  redeemHandoff(code: string): PairSessionResponse {
    this.#ensureOpen();
    const digest = tokenDigest(code);
    if (!digest) throw new AppError('PAIRING_UNAVAILABLE');
    const token = this.#uniqueToken();
    const snapshot = this.#store.consumeHandoff(digest, token.digest, this.#now());
    if (!snapshot) throw new AppError('PAIRING_UNAVAILABLE');
    return {
      sessionId: snapshot.sessionId,
      role: 'viewer',
      token: token.raw,
      expiresAt: snapshot.expiresAt,
    };
  }

  renewPairing(id: string): Pick<CreateSessionResponse, 'pairingCode' | 'pairingExpiresAt'> {
    const now = this.#now();
    this.#store.sweep(now);
    const snapshot = this.#store.snapshot(id, now);
    if (!snapshot) throw new AppError('UNAUTHENTICATED');
    const pairingExpiresAt = Math.min(now + LIMITS.pairingTtlMs, snapshot.expiresAt);
    for (let attempt = 0; attempt < 8; attempt++) {
      const pairingCode = this.#codes.create();
      const digest = this.#codes.digest(pairingCode);
      if (!digest || !this.#store.canIssuePairing(digest)) continue;
      if (!this.#store.replacePairing(id, { digest, expiresAt: pairingExpiresAt }, now))
        throw new AppError('INVALID_STATE');
      return { pairingCode, pairingExpiresAt };
    }
    throw new AppError('INTERNAL_ERROR');
  }

  createPractice(authorizedUse: unknown): ViewerSessionResponse {
    this.#ensureOpen();
    if (authorizedUse !== true) throw new AppError('FORBIDDEN');
    const now = this.#now();
    this.#store.sweep(now);
    const sessionId = randomUUID();
    const providers = this.#providerFactory?.();
    const expiresAt = now + LIMITS.sessionTtlMs;
    const token = this.#uniqueToken();
    this.#store.insert({
      ...(providers && { providers }),
      snapshot: {
        sessionId,
        revision: 0,
        expiresAt,
        captureState: 'unavailable',
        transcripts: [],
        answers: [],
      },
      captureDigest: null,
      viewerDigest: token.digest,
      pairing: null,
      ownerAuthDeadline: now + LIMITS.pairingTtlMs,
    });
    return { sessionId, role: 'viewer', token: token.raw, expiresAt };
  }

  authenticate(token: unknown): AuthenticatedSession {
    this.#ensureOpen();
    const digest = tokenDigest(token);
    if (digest === null) throw new AppError('UNAUTHENTICATED');
    return this.authenticateDigest(digest);
  }

  // Internal transport API only; digests are never accepted from network clients.
  authenticateDigest(digest: string): AuthenticatedSession {
    this.#ensureOpen();
    const identity = this.#store.resolve(digest, this.#now());
    if (!identity) throw new AppError('UNAUTHENTICATED');
    return Object.freeze(identity);
  }

  // Require a current credential rather than trusting a client-supplied session ID.
  snapshot(token: unknown): SessionSnapshot {
    const identity = this.authenticate(token);
    const snapshot = this.#store.snapshot(identity.sessionId, this.#now());
    if (!snapshot) throw new AppError('UNAUTHENTICATED');
    return snapshot;
  }

  end(token: unknown): void {
    const identity = this.authenticate(token);
    if (identity.invited) throw new AppError('FORBIDDEN');
    this.#store.remove(identity.sessionId);
  }

  // Internal server-only lifecycle methods. Never call these with untrusted IDs.
  snapshotById(id: string): SessionSnapshot | null {
    return this.#store.snapshot(id, this.#now());
  }

  captureStateById(id: string): CaptureState | null {
    return this.#store.captureState(id, this.#now());
  }

  hasViewer(id: string): boolean {
    return this.#store.hasViewer(id);
  }

  isPractice(id: string): boolean {
    return this.#store.isPractice(id);
  }

  updateCaptureState(id: string, state: CaptureState): SessionSnapshot | null {
    return this.#store.updateCaptureState(id, state, this.#now());
  }

  mutateSnapshot(id: string, apply: (snapshot: SessionSnapshot) => void): SessionSnapshot | null {
    return this.#store.mutateSnapshot(id, this.#now(), apply);
  }

  terminate(id: string): void {
    this.#store.remove(id);
  }

  sweep(): void {
    this.#store.sweep(this.#now());
  }

  close(): void {
    this.#closed = true;
    this.#store.clear();
  }

  #ensureOpen(): void {
    if (this.#closed) throw new AppError('BACKPRESSURE');
  }

  #uniqueToken(exclude?: string): { raw: string; digest: string } {
    for (let attempt = 0; attempt < 8; attempt++) {
      const raw = createToken();
      const digest = tokenDigest(raw);
      if (
        digest !== null &&
        digest !== exclude &&
        !this.#store.hasCredential(digest) &&
        !this.#store.hasInvitation(digest)
      )
        return { raw, digest };
    }
    throw new AppError('INTERNAL_ERROR');
  }
}
