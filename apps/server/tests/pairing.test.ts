import { LIMITS, pairingCodeSchema } from '@shadow-mind/shared';
import { describe, expect, it, vi } from 'vitest';
import { PairingCodes } from '../src/sessions/pairing.js';
import { RequestLimiter } from '../src/sessions/session.routes.js';
import { SessionService } from '../src/sessions/session.service.js';

describe('single-use pairing', () => {
  it('preserves leading zeros and refuses to reissue recently consumed codes', () => {
    const createCode = vi
      .spyOn(PairingCodes.prototype, 'create')
      .mockReturnValueOnce('000001')
      .mockReturnValueOnce('000001')
      .mockReturnValueOnce('000002');
    try {
      const sessions = new SessionService();
      const capture = sessions.create();
      const viewer = sessions.pair(capture.pairingCode);
      expect(capture.pairingCode).toBe('000001');
      const replacement = sessions.renewPairing(capture.sessionId);
      expect(replacement.pairingCode).toBe('000002');
      expect(() => sessions.authenticate(viewer.token)).toThrow('UNAUTHENTICATED');
      expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
      expect(sessions.pair(replacement.pairingCode).sessionId).toBe(capture.sessionId);
    } finally {
      createCode.mockRestore();
    }
  });
  it('generates codes and keys their digests independently', () => {
    const codes = new PairingCodes();
    const code = codes.create();
    expect(pairingCodeSchema.safeParse(code).success).toBe(true);
    expect(codes.digest(code)).toMatch(/^[a-f0-9]{64}$/);
    expect(codes.digest(code)).not.toBe(new PairingCodes().digest(code));
    expect(codes.digest('invalid')).toBeNull();
  });

  it('consumes a code once and issues exactly one viewer credential', () => {
    const sessions = new SessionService();
    const capture = sessions.create();
    expect(sessions.pair(capture.pairingCode).sessionId).toBe(capture.sessionId);
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
  });

  it('expires codes exactly at their deadline without ending capture credentials', () => {
    let now = 1_000;
    const sessions = new SessionService({ now: () => now });
    const capture = sessions.create();
    sessions.authenticate(capture.token);
    now += LIMITS.pairingTtlMs;
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
    expect(sessions.authenticate(capture.token).role).toBe('capture');
  });

  it('invalidates an unused code when its session ends', () => {
    const sessions = new SessionService();
    const capture = sessions.create();
    sessions.end(capture.token);
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
  });
});

describe('session invitations', () => {
  it('resolves a separate reusable invitation only after owner authentication', () => {
    const sessions = new SessionService();
    const capture = sessions.create();
    expect(capture.invitationCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(capture.invitationCode).not.toBe(capture.token);
    expect(() => sessions.resolveInvitation(capture.invitationCode)).toThrow('PAIRING_UNAVAILABLE');
    expect(() => sessions.authenticate(capture.invitationCode)).toThrow('UNAUTHENTICATED');
    sessions.authenticate(capture.token);
    for (let i = 0; i < 3; i++)
      expect(sessions.resolveInvitation(capture.invitationCode).sessionId).toBe(capture.sessionId);
    expect(sessions.hasViewer(capture.sessionId)).toBe(false);
    const viewer = sessions.pair(capture.pairingCode);
    expect(sessions.resolveInvitation(capture.invitationCode).sessionId).toBe(viewer.sessionId);
    expect(sessions.authenticate(viewer.token).role).toBe('viewer');
    sessions.end(capture.token);
    expect(() => sessions.resolveInvitation(capture.invitationCode)).toThrow('PAIRING_UNAVAILABLE');
  });

  it('expires invitations at the session deadline, not the pairing deadline', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now });
    const capture = sessions.create();
    sessions.authenticate(capture.token);
    now = capture.pairingExpiresAt;
    expect(sessions.resolveInvitation(capture.invitationCode).sessionId).toBe(capture.sessionId);
    now = capture.expiresAt;
    expect(() => sessions.resolveInvitation(capture.invitationCode)).toThrow('PAIRING_UNAVAILABLE');
  });
});

describe('request quotas', () => {
  it('limits individual clients and resets at the window boundary', () => {
    let now = 1_000;
    const limiter = new RequestLimiter(1, 3, () => now);
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('a')).toBe(60);
    now += 59_999;
    expect(limiter.take('a')).toBe(1);
    now++;
    expect(limiter.take('a')).toBeNull();
  });

  it('caps aggregate requests even across distinct client addresses', () => {
    const limiter = new RequestLimiter(2, 2, () => 1000);
    expect(limiter.take('a')).toBeNull();
    expect(limiter.take('b')).toBeNull();
    expect(limiter.take('c')).toBe(60);
  });
});
