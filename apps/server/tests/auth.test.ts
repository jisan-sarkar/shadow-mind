import { tokenSchema } from '@shadow-mind/shared';
import { describe, expect, it } from 'vitest';
import { authorize, requireRole } from '../src/auth/auth.js';
import { createToken, tokenDigest } from '../src/auth/tokens.js';
import { SessionService } from '../src/sessions/session.service.js';

describe('session credentials', () => {
  it('creates 32 random bytes encoded as unpadded base64url', () => {
    const first = createToken();
    const second = createToken();
    expect(tokenSchema.safeParse(first).success).toBe(true);
    expect(Buffer.from(first, 'base64url')).toHaveLength(32);
    expect(first).not.toBe(second);
    expect(tokenDigest(first)).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenDigest(first)).not.toBe(first);
  });

  it('rejects malformed and unknown credentials', () => {
    const sessions = new SessionService();
    expect(tokenDigest('invalid')).toBeNull();
    expect(() => sessions.authenticate('invalid')).toThrow('UNAUTHENTICATED');
    expect(() => sessions.authenticate(createToken())).toThrow('UNAUTHENTICATED');
  });

  it('binds each token to its server-assigned session and role', () => {
    const sessions = new SessionService();
    const capture = sessions.create(true);
    const viewer = sessions.pair(capture.pairingCode);
    expect(viewer.token).not.toBe(capture.token);
    expect(sessions.authenticate(capture.token)).toEqual({
      sessionId: capture.sessionId,
      role: 'capture',
    });
    expect(sessions.authenticate(viewer.token)).toEqual({
      sessionId: capture.sessionId,
      role: 'viewer',
    });
    expect(sessions.authenticate(sessions.create(true).token).sessionId).not.toBe(
      capture.sessionId,
    );
  });

  it('checks role permissions without trusting client claims', () => {
    const sessions = new SessionService();
    const capture = sessions.create(true);
    const viewer = sessions.pair(capture.pairingCode);
    expect(authorize(sessions, viewer.token, 'input.manual').role).toBe('viewer');
    expect(() => authorize(sessions, viewer.token, 'input.audio')).toThrow('FORBIDDEN');
    expect(() => authorize(sessions, viewer.token, 'capture.state')).toThrow('FORBIDDEN');
    expect(() => authorize(sessions, capture.token, 'input.manual')).toThrow('FORBIDDEN');
    expect(() => authorize(sessions, capture.token, 'auth')).toThrow('FORBIDDEN');
    expect(() => requireRole(sessions.authenticate(viewer.token), 'capture')).toThrow('FORBIDDEN');
  });

  it('rechecks authorization after session termination', () => {
    const sessions = new SessionService();
    const capture = sessions.create(true);
    const viewer = sessions.pair(capture.pairingCode);
    sessions.end(viewer.token);
    expect(() => authorize(sessions, capture.token, 'ping')).toThrow('UNAUTHENTICATED');
    expect(() => authorize(sessions, viewer.token, 'session.sync')).toThrow('UNAUTHENTICATED');
  });
});
