import { LIMITS, sessionSnapshotSchema } from '@shadow-mind/shared';
import type { CaptureState, Role, SessionSnapshot } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';

export type SessionRecord = {
  snapshot: SessionSnapshot;
  captureDigest: string | null;
  viewerDigest: string | null;
  pairing: { digest: string; expiresAt: number } | null;
};

type Credential = { sessionId: string; role: Role };

// Single-process store. All mutations are synchronous; do not introduce awaits
// between a pairing lookup and consumption. Never store raw tokens or codes.
export class SessionStore {
  readonly #sessions = new Map<string, SessionRecord>();
  readonly #credentials = new Map<string, Credential>();
  readonly #pairing = new Map<string, string>();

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

  hasPairing(digest: string): boolean {
    return this.#pairing.has(digest);
  }

  hasViewer(id: string): boolean {
    return this.#sessions.get(id)?.viewerDigest != null;
  }

  isPractice(id: string): boolean {
    return this.#sessions.get(id)?.captureDigest === null;
  }

  insert(record: SessionRecord): void {
    const id = record.snapshot.sessionId;
    if (this.size >= this.capacity) throw new AppError('BACKPRESSURE');
    const { captureDigest, viewerDigest, pairing } = record;
    if (
      this.#sessions.has(id) ||
      (captureDigest === null
        ? viewerDigest === null || this.hasCredential(viewerDigest) || pairing !== null
        : this.hasCredential(captureDigest) ||
          viewerDigest !== null ||
          pairing === null ||
          this.hasPairing(pairing.digest))
    ) {
      throw new AppError('INTERNAL_ERROR');
    }
    this.#sessions.set(id, record);
    if (captureDigest !== null)
      this.#credentials.set(captureDigest, { sessionId: id, role: 'capture' });
    if (viewerDigest !== null)
      this.#credentials.set(viewerDigest, { sessionId: id, role: 'viewer' });
    if (pairing !== null) this.#pairing.set(pairing.digest, id);
  }

  resolve(digest: string, now: number): Credential | null {
    const credential = this.#credentials.get(digest);
    if (!credential) return null;
    const record = this.#sessions.get(credential.sessionId);
    if (!record) return null;
    if (record.snapshot.expiresAt <= now) {
      this.remove(credential.sessionId);
      return null;
    }
    return { ...credential };
  }

  snapshot(id: string, now: number): SessionSnapshot | null {
    const record = this.#sessions.get(id);
    if (!record) return null;
    if (record.snapshot.expiresAt <= now) {
      this.remove(id);
      return null;
    }
    return structuredClone(record.snapshot);
  }

  updateCaptureState(id: string, state: CaptureState, now: number): SessionSnapshot | null {
    const record = this.#sessions.get(id);
    if (!record) return null;
    if (record.snapshot.expiresAt <= now) {
      this.remove(id);
      return null;
    }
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
    const record = this.#sessions.get(id);
    const snapshot = this.snapshot(id, now);
    if (!record || !snapshot) return null;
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
    const record = this.#sessions.get(id);
    if (!record || record.pairing?.digest !== digest || record.viewerDigest !== null) return null;
    if (record.snapshot.expiresAt <= now) {
      this.remove(id);
      return null;
    }
    if (record.pairing.expiresAt <= now) {
      this.#pairing.delete(digest);
      record.pairing = null;
      return null;
    }
    if (this.hasCredential(viewerDigest)) throw new AppError('INTERNAL_ERROR');
    this.#pairing.delete(digest);
    record.pairing = null;
    record.viewerDigest = viewerDigest;
    this.#credentials.set(viewerDigest, { sessionId: id, role: 'viewer' });
    return structuredClone(record.snapshot);
  }

  remove(id: string): boolean {
    const record = this.#sessions.get(id);
    if (!record) return false;
    if (record.captureDigest !== null) this.#credentials.delete(record.captureDigest);
    if (record.viewerDigest !== null) this.#credentials.delete(record.viewerDigest);
    if (record.pairing !== null) this.#pairing.delete(record.pairing.digest);
    record.snapshot.transcripts.length = 0;
    record.snapshot.answers.length = 0;
    this.#sessions.delete(id);
    return true;
  }

  sweep(now: number): void {
    for (const [id, record] of this.#sessions) {
      if (record.snapshot.expiresAt <= now) {
        this.remove(id);
      } else if (record.pairing !== null && record.pairing.expiresAt <= now) {
        this.#pairing.delete(record.pairing.digest);
        record.pairing = null;
      }
    }
  }

  clear(): void {
    for (const id of this.#sessions.keys()) this.remove(id);
  }
}
