import type { PipelineProviders } from '../providers/types.js';
import { LIMITS, sessionSnapshotSchema } from '@shadow-mind/shared';
import type { CaptureState, Role, SessionSnapshot } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';

export type SessionRecord = {
  snapshot: SessionSnapshot;
  providers?: PipelineProviders;
  captureDigest: string | null;
  viewerDigest: string | null;
  pairing: { digest: string; expiresAt: number } | null;
  handoff?: { digest: string; expiresAt: number };
  invitationDigest?: string;
  invitedViewerDigests?: Set<string>;
  ownerAuthDeadline: number | null;
};

type Credential = { sessionId: string; role: Role; invited?: true };

// Single-process store. All mutations are synchronous; do not introduce awaits
// between a pairing lookup and consumption. Never store raw tokens or codes.
export class SessionStore {
  readonly #sessions = new Map<string, SessionRecord>();
  readonly #credentials = new Map<string, Credential>();
  readonly #invitations = new Map<string, string>();
  readonly #pairing = new Map<string, string>();
  readonly #retiredPairing = new Map<string, number>();

  constructor(private readonly capacity = 100) {
    if (!Number.isSafeInteger(capacity) || capacity < 1)
      throw new Error('Invalid session capacity');
  }

  get size(): number {
    return this.#sessions.size;
  }

  hasCredential(digest: string): boolean {
    return this.#credentials.has(digest);
  }

  hasInvitation(digest: string): boolean {
    return this.#invitations.has(digest);
  }

  // Internal lookup only. Resolving an invitation does not authenticate a
  // viewer, consume a pairing code, or change capture state.
  resolveInvitation(digest: string, now: number): SessionSnapshot | null {
    const id = this.#invitations.get(digest);
    if (!id) return null;
    const record = this.#current(id, now);
    if (!record?.captureDigest || record.ownerAuthDeadline !== null) return null;
    return structuredClone(record.snapshot);
  }

  // Issue a distinct viewer credential per device without replacing existing viewers.
  consumeInvitation(digest: string, viewerDigest: string, now: number): SessionSnapshot | null {
    const id = this.#invitations.get(digest);
    if (!id) return null;
    const record = this.#current(id, now);
    if (!record?.captureDigest || record.ownerAuthDeadline !== null) return null;
    const viewers = (record.invitedViewerDigests ??= new Set<string>());
    if (viewers.size >= 32) throw new AppError('BACKPRESSURE');
    if (this.hasCredential(viewerDigest) || this.hasInvitation(viewerDigest))
      throw new AppError('INTERNAL_ERROR');
    viewers.add(viewerDigest);
    this.#credentials.set(viewerDigest, { sessionId: id, role: 'viewer', invited: true });
    return structuredClone(record.snapshot);
  }

  hasPairing(digest: string): boolean {
    return this.#pairing.has(digest);
  }

  canIssuePairing(digest: string): boolean {
    return !this.#pairing.has(digest) && !this.#retiredPairing.has(digest);
  }

  #retirePairing(pairing: NonNullable<SessionRecord['pairing']>): void {
    this.#pairing.delete(pairing.digest);
    this.#retiredPairing.set(pairing.digest, pairing.expiresAt);
  }

  hasViewer(id: string): boolean {
    const record = this.#sessions.get(id);
    return record?.viewerDigest != null || Boolean(record?.invitedViewerDigests?.size);
  }

  isPractice(id: string): boolean {
    return this.#sessions.get(id)?.captureDigest === null;
  }

  insert(record: SessionRecord): void {
    const id = record.snapshot.sessionId;
    if (this.size >= this.capacity) throw new AppError('BACKPRESSURE');
    const { captureDigest, viewerDigest, pairing, invitationDigest } = record;
    if (
      this.#sessions.has(id) ||
      (invitationDigest !== undefined &&
        (captureDigest === null ||
          invitationDigest === captureDigest ||
          this.hasCredential(invitationDigest) ||
          this.hasInvitation(invitationDigest))) ||
      (captureDigest === null
        ? viewerDigest === null || this.hasCredential(viewerDigest) || pairing !== null
        : this.hasCredential(captureDigest) ||
          viewerDigest !== null ||
          pairing === null ||
          !this.canIssuePairing(pairing.digest))
    ) {
      throw new AppError('INTERNAL_ERROR');
    }
    this.#sessions.set(id, record);
    if (captureDigest !== null)
      this.#credentials.set(captureDigest, { sessionId: id, role: 'capture' });
    if (viewerDigest !== null)
      this.#credentials.set(viewerDigest, { sessionId: record.snapshot.sessionId, role: 'viewer' });
    if (pairing !== null) this.#pairing.set(pairing.digest, id);
    if (invitationDigest !== undefined) this.#invitations.set(invitationDigest, id);
  }

  resolve(digest: string, now: number): Credential | null {
    const credential = this.#credentials.get(digest);
    if (!credential) return null;
    const record = this.#current(credential.sessionId, now);
    if (!record) return null;
    if (credential.role === 'capture' || record.captureDigest === null)
      record.ownerAuthDeadline = null;
    return { ...credential };
  }

  #current(id: string, now: number): SessionRecord | undefined {
    const record = this.#sessions.get(id);
    if (
      record &&
      (record.snapshot.expiresAt <= now ||
        (record.ownerAuthDeadline !== null && record.ownerAuthDeadline <= now))
    ) {
      this.remove(id);
      return undefined;
    }
    return record;
  }

  providers(id: string, now: number) {
    return this.#current(id, now)?.providers;
  }

  captureState(id: string, now: number): CaptureState | null {
    return this.#current(id, now)?.snapshot.captureState ?? null;
  }

  snapshot(id: string, now: number): SessionSnapshot | null {
    const record = this.#current(id, now);
    return record ? structuredClone(record.snapshot) : null;
  }

  updateCaptureState(id: string, state: CaptureState, now: number): SessionSnapshot | null {
    const record = this.#current(id, now);
    if (!record) return null;
    if (record.snapshot.captureState !== state) {
      record.snapshot.captureState = state;
      record.snapshot.revision++;
    }
    return structuredClone(record.snapshot);
  }

  // Internal atomic state mutation: validate before replacing the authoritative state.
  mutateSnapshot(
    id: string,
    now: number,
    apply: (snapshot: SessionSnapshot) => void,
  ): SessionSnapshot | null {
    const record = this.#current(id, now);
    if (!record) return null;
    const snapshot = structuredClone(record.snapshot);
    apply(snapshot);
    snapshot.revision = record.snapshot.revision + 1;
    // Keep the newest answer and transcript while preserving room for the envelope.
    while (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > LIMITS.maxWireBytes - 4096) {
      if (snapshot.transcripts.length > 1) snapshot.transcripts.shift();
      else if (snapshot.answers.length > 1) snapshot.answers.shift();
      else throw new AppError('BACKPRESSURE');
    }
    if (!sessionSnapshotSchema.safeParse(snapshot).success) throw new AppError('INTERNAL_ERROR');
    record.snapshot = snapshot;
    return structuredClone(snapshot);
  }

  consumePairing(digest: string, viewerDigest: string, now: number): SessionSnapshot | null {
    const id = this.#pairing.get(digest);
    if (!id) return null;
    const record = this.#current(id, now);
    if (!record || record.pairing?.digest !== digest || record.viewerDigest !== null) return null;
    if (record.pairing.expiresAt <= now) {
      this.#pairing.delete(digest);
      record.pairing = null;
      return null;
    }
    return this.#attachViewer(record, viewerDigest);
  }

  issueHandoff(id: string, digest: string, now: number): boolean {
    const record = this.#current(id, now);
    if (!record?.captureDigest) return false;
    if (record.viewerDigest) {
      this.#credentials.delete(record.viewerDigest);
      record.viewerDigest = null;
    }
    record.handoff = { digest, expiresAt: now + 30_000 };
    return true;
  }

  consumeHandoff(digest: string, viewerDigest: string, now: number): SessionSnapshot | null {
    for (const [id, entry] of this.#sessions) {
      if (entry.handoff?.digest !== digest) continue;
      const record = this.#current(id, now);
      if (!record?.handoff || record.handoff.expiresAt <= now || record.viewerDigest !== null)
        return null;
      return this.#attachViewer(record, viewerDigest);
    }
    return null;
  }

  #attachViewer(record: SessionRecord, viewerDigest: string): SessionSnapshot {
    if (this.hasCredential(viewerDigest)) throw new AppError('INTERNAL_ERROR');
    if (record.pairing) this.#retirePairing(record.pairing);
    record.pairing = null;
    delete record.handoff;
    record.viewerDigest = viewerDigest;
    this.#credentials.set(viewerDigest, { sessionId: record.snapshot.sessionId, role: 'viewer' });
    return structuredClone(record.snapshot);
  }

  replacePairing(id: string, pairing: NonNullable<SessionRecord['pairing']>, now: number): boolean {
    const record = this.#current(id, now);
    if (!record?.captureDigest) return false;
    if (record.viewerDigest !== null) this.#credentials.delete(record.viewerDigest);
    if (record.pairing !== null) this.#retirePairing(record.pairing);
    record.viewerDigest = null;
    delete record.handoff;
    record.pairing = pairing;
    this.#pairing.set(pairing.digest, id);
    return true;
  }

  remove(id: string): boolean {
    const record = this.#sessions.get(id);
    if (!record) return false;
    if (record.captureDigest !== null) this.#credentials.delete(record.captureDigest);
    if (record.viewerDigest !== null) this.#credentials.delete(record.viewerDigest);
    if (record.pairing !== null) this.#retirePairing(record.pairing);
    if (record.invitationDigest !== undefined) this.#invitations.delete(record.invitationDigest);
    for (const digest of record.invitedViewerDigests ?? []) this.#credentials.delete(digest);
    record.snapshot.transcripts.length = 0;
    record.snapshot.answers.length = 0;
    this.#sessions.delete(id);
    return true;
  }

  sweep(now: number): void {
    for (const [digest, expiresAt] of this.#retiredPairing) {
      if (expiresAt <= now) this.#retiredPairing.delete(digest);
    }
    for (const id of this.#sessions.keys()) {
      const record = this.#current(id, now);
      if (record?.pairing && record.pairing.expiresAt <= now) {
        this.#pairing.delete(record.pairing.digest);
        record.pairing = null;
      }
    }
  }

  clear(): void {
    for (const id of this.#sessions.keys()) this.remove(id);
    this.#retiredPairing.clear();
  }
}
