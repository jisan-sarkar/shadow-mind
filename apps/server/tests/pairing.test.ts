import { LIMITS, pairingCodeSchema } from '@shadow-mind/shared';
import { describe, expect, it } from 'vitest';
import { PairingCodes } from '../src/sessions/pairing.js';
import { RequestLimiter } from '../src/sessions/session.routes.js';
import { SessionService } from '../src/sessions/session.service.js';

describe('single-use pairing', () => {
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
    const capture = sessions.create(true);
    expect(sessions.pair(capture.pairingCode).sessionId).toBe(capture.sessionId);
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
  });

  it('expires codes exactly at their deadline without ending capture credentials', () => {
    let now = 1_000;
    const sessions = new SessionService({ now: () => now });
    const capture = sessions.create(true);
    now += LIMITS.pairingTtlMs;
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
    expect(sessions.authenticate(capture.token).role).toBe('capture');
  });

  it('invalidates an unused code when its session ends', () => {
    const sessions = new SessionService();
    const capture = sessions.create(true);
    sessions.end(capture.token);
    expect(() => sessions.pair(capture.pairingCode)).toThrow('PAIRING_UNAVAILABLE');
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
