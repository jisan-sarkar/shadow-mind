import {
  API_PATHS,
  LIMITS,
  createSessionResponseSchema,
  pairSessionResponseSchema,
  sessionSnapshotSchema,
} from '@shadow-mind/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { SessionService } from '../src/sessions/session.service.js';

const testConfig = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('session lifecycle', () => {
  it('requires explicit authorized-use acknowledgment', () => {
    const sessions = new SessionService();
    expect(() => sessions.create(false)).toThrow('FORBIDDEN');
    expect(sessions.size).toBe(0);
  });

  it('creates an idle session and returns independent snapshots', () => {
    const sessions = new SessionService({ now: () => 1000 });
    const capture = createSessionResponseSchema.parse(sessions.create(true));
    const snapshot = sessionSnapshotSchema.parse(sessions.snapshot(capture.token));
    expect(snapshot.captureState).toBe('idle');
    expect(snapshot.revision).toBe(0);
    expect(snapshot.expiresAt).toBe(1000 + LIMITS.sessionTtlMs);
    const copy = sessions.snapshot(capture.token);
    copy.captureState = 'active';
    expect(sessions.snapshot(capture.token).captureState).toBe('idle');
  });

  it('expires both credentials and removes state exactly at the deadline', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now });
    const capture = sessions.create(true);
    const viewer = sessions.pair(capture.pairingCode);
    now = capture.expiresAt;
    expect(() => sessions.authenticate(capture.token)).toThrow('UNAUTHENTICATED');
    expect(() => sessions.authenticate(viewer.token)).toThrow('UNAUTHENTICATED');
    expect(sessions.size).toBe(0);
  });

  it('bounds capacity and frees expired entries before creation', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now, capacity: 1 });
    const capture = sessions.create(true);
    expect(() => sessions.create(true)).toThrow('BACKPRESSURE');
    now = capture.expiresAt;
    expect(sessions.create(true).sessionId).not.toBe(capture.sessionId);
    expect(sessions.size).toBe(1);
  });

  it('clears sessions and prevents new operations on close', () => {
    const sessions = new SessionService();
    sessions.create(true);
    sessions.close();
    sessions.close();
    expect(sessions.size).toBe(0);
    expect(() => sessions.create(true)).toThrow('BACKPRESSURE');
  });
});

describe('session REST routes', () => {
  it('creates and pairs a session using shared response contracts without caching', async () => {
    const app = buildApp(testConfig);
    try {
      const create = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: 1, authorizedUse: true },
      });
      expect(create.statusCode).toBe(201);
      expect(create.headers['cache-control']).toBe('no-store');
      const capture = createSessionResponseSchema.parse(create.json());
      const pair = await app.inject({
        method: 'POST',
        url: API_PATHS.pair,
        payload: { version: 1, pairingCode: capture.pairingCode },
      });
      expect(pair.statusCode).toBe(200);
      expect(pair.headers['cache-control']).toBe('no-store');
      const viewer = pairSessionResponseSchema.parse(pair.json());
      expect(viewer.sessionId).toBe(capture.sessionId);
      const replay = await app.inject({
        method: 'POST',
        url: API_PATHS.pair,
        payload: { version: 1, pairingCode: capture.pairingCode },
      });
      expect(replay.statusCode).toBe(404);
      expect(replay.json()).toEqual({ error: { code: 'PAIRING_UNAVAILABLE', retryable: false } });
    } finally {
      await app.close();
    }
    expect(app.sessions.size).toBe(0);
  });

  it('rejects untrusted browser origins and accepts configured origins on both routes', async () => {
    const origin = 'http://127.0.0.1:8080';
    const extensionOrigin = `chrome-extension://${'a'.repeat(32)}`;
    const app = buildApp(
      loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        WS_ALLOWED_ORIGINS: `${origin},${extensionOrigin}`,
      }),
    );
    try {
      const create = {
        method: 'POST' as const,
        url: API_PATHS.sessions,
        payload: { version: 1, authorizedUse: true },
      };
      for (const blocked of ['https://untrusted.example', 'null', 'http://127.0.0.1:9999']) {
        const response = await app.inject({ ...create, headers: { origin: blocked } });
        expect(response.statusCode).toBe(403);
        expect(response.json().error.code).toBe('FORBIDDEN');
      }
      expect(app.sessions.size).toBe(0);
      const allowed = await app.inject({ ...create, headers: { origin: extensionOrigin } });
      expect(allowed.statusCode).toBe(201);
      const capture = createSessionResponseSchema.parse(allowed.json());
      const pair = {
        method: 'POST' as const,
        url: API_PATHS.pair,
        payload: { version: 1, pairingCode: capture.pairingCode },
      };
      expect(
        (await app.inject({ ...pair, headers: { origin: 'https://untrusted.example' } }))
          .statusCode,
      ).toBe(403);
      expect((await app.inject({ ...pair, headers: { origin } })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('rejects unsupported versions, unknown fields, missing consent and non-JSON bodies', async () => {
    const app = buildApp(testConfig);
    try {
      for (const payload of [
        { version: 1, authorizedUse: false },
        { version: 1, authorizedUse: true, role: 'viewer' },
      ]) {
        const result = await app.inject({ method: 'POST', url: API_PATHS.sessions, payload });
        expect(result.statusCode).toBe(400);
      }
      const wrongVersion = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: 2, authorizedUse: true },
      });
      expect(wrongVersion.json().error.code).toBe('UNSUPPORTED_VERSION');
      const plain = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        headers: { 'content-type': 'text/plain' },
        payload: '{"version":1,"authorizedUse":true}',
      });
      expect(plain.statusCode).toBe(400);
      expect(app.sessions.size).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('rate-limits malformed requests before parsing and returns Retry-After', async () => {
    const app = buildApp(testConfig);
    try {
      for (let i = 0; i < 10; i++) {
        const response = await app.inject({
          method: 'POST',
          url: API_PATHS.sessions,
          payload: { version: 1 },
        });
        expect(response.statusCode).toBe(400);
      }
      const limited = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: 1, authorizedUse: true },
      });
      expect(limited.statusCode).toBe(429);
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
      expect(limited.json().error.code).toBe('RATE_LIMITED');
      expect(app.sessions.size).toBe(0);
    } finally {
      await app.close();
    }
  });
});
