import {
  API_PATHS,
  LIMITS,
  PROTOCOL_VERSION,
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
  it('requires explicit authorized use for standalone practice', () => {
    const sessions = new SessionService();
    expect(() => sessions.createPractice(false)).toThrow('FORBIDDEN');
    expect(sessions.size).toBe(0);
  });

  it('creates an idle session and returns independent snapshots', () => {
    const sessions = new SessionService({ now: () => 1000 });
    const capture = createSessionResponseSchema.parse(sessions.create());
    const snapshot = sessionSnapshotSchema.parse(sessions.snapshot(capture.token));
    expect(snapshot.captureState).toBe('idle');
    expect(snapshot.revision).toBe(0);
    expect(snapshot.expiresAt).toBe(1000 + LIMITS.sessionTtlMs);
    const copy = sessions.snapshot(capture.token);
    copy.captureState = 'active';
    expect(sessions.snapshot(capture.token).captureState).toBe('idle');
  });

  it('joins an authenticated owner session on multiple devices after the legacy code expires', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now });
    const owner = sessions.create();
    expect(() => sessions.joinInvitation(owner.invitationCode)).toThrow('PAIRING_UNAVAILABLE');
    sessions.authenticate(owner.token);
    now = owner.pairingExpiresAt + 1;
    const desktop = sessions.joinInvitation(owner.invitationCode);
    const phone = sessions.joinInvitation(owner.invitationCode);
    expect(desktop.sessionId).toBe(owner.sessionId);
    expect(phone.sessionId).toBe(owner.sessionId);
    expect(desktop.token).not.toBe(phone.token);
    expect(sessions.authenticate(desktop.token)).toMatchObject({ role: 'viewer', invited: true });
    expect(sessions.authenticate(phone.token)).toMatchObject({ role: 'viewer', invited: true });
    expect(() => sessions.authenticate(owner.invitationCode)).toThrow('UNAUTHENTICATED');
    expect(() => sessions.end(phone.token)).toThrow('FORBIDDEN');
    sessions.end(owner.token);
    expect(() => sessions.joinInvitation(owner.invitationCode)).toThrow('PAIRING_UNAVAILABLE');
    expect(() => sessions.authenticate(desktop.token)).toThrow('UNAUTHENTICATED');
    expect(() => sessions.authenticate(phone.token)).toThrow('UNAUTHENTICATED');
  });

  it('expires both credentials and removes state exactly at the deadline', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now });
    const capture = sessions.create();
    const viewer = sessions.pair(capture.pairingCode);
    now = capture.expiresAt;
    expect(() => sessions.authenticate(capture.token)).toThrow('UNAUTHENTICATED');
    expect(() => sessions.authenticate(viewer.token)).toThrow('UNAUTHENTICATED');
    expect(sessions.size).toBe(0);
  });

  it('bounds capacity and frees expired entries before creation', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now, capacity: 1 });
    const capture = sessions.create();
    expect(() => sessions.create()).toThrow('BACKPRESSURE');
    now = capture.expiresAt;
    expect(sessions.create().sessionId).not.toBe(capture.sessionId);
    expect(sessions.size).toBe(1);
  });

  it('reclaims a session without its owner at the pairing deadline even if a viewer joined', () => {
    let now = 1000;
    const sessions = new SessionService({ now: () => now, capacity: 1 });
    const capture = sessions.create();
    const viewer = sessions.pair(capture.pairingCode);
    expect(sessions.authenticate(viewer.token).role).toBe('viewer');
    now = capture.pairingExpiresAt;
    expect(() => sessions.authenticate(viewer.token)).toThrow('UNAUTHENTICATED');
    expect(() => sessions.authenticate(capture.token)).toThrow('UNAUTHENTICATED');
    const practice = sessions.createPractice(true);
    expect(sessions.authenticate(practice.token).role).toBe('viewer');
    now += LIMITS.pairingTtlMs;
    expect(sessions.authenticate(practice.token).role).toBe('viewer');
  });

  it('clears sessions and prevents new operations on close', () => {
    const sessions = new SessionService();
    sessions.create();
    sessions.close();
    sessions.close();
    expect(sessions.size).toBe(0);
    expect(() => sessions.create()).toThrow('BACKPRESSURE');
  });
});

describe('session REST routes', () => {
  it('redeems the same invitation into independent viewer tokens and revokes them on end', async () => {
    const app = buildApp(testConfig);
    try {
      const owner = app.sessions.create();
      app.sessions.authenticate(owner.token);
      const join = () =>
        app.inject({
          method: 'POST',
          url: API_PATHS.join,
          payload: { version: PROTOCOL_VERSION, code: owner.invitationCode },
        });
      const results = await Promise.all([join(), join()]);
      expect(results.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
      const viewers = results.map((result) => pairSessionResponseSchema.parse(result.json()));
      expect(viewers.map((viewer) => viewer.sessionId)).toEqual([owner.sessionId, owner.sessionId]);
      expect(viewers[0]?.token).not.toBe(viewers[1]?.token);
      app.sessions.end(owner.token);
      expect((await join()).statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
  it('issues one viewer credential when pairing requests arrive together', async () => {
    const app = buildApp(testConfig);
    try {
      const session = app.sessions.create();
      const pair = () =>
        app.inject({
          method: 'POST',
          url: API_PATHS.pair,
          payload: { version: PROTOCOL_VERSION, pairingCode: session.pairingCode },
        });
      const results = await Promise.all([pair(), pair()]);
      expect(results.map(({ statusCode }) => statusCode).sort()).toEqual([200, 404]);
      const accepted = results.find(({ statusCode }) => statusCode === 200);
      const viewer = pairSessionResponseSchema.parse(accepted?.json());
      expect(app.sessions.authenticate(viewer.token)).toEqual({
        sessionId: session.sessionId,
        role: 'viewer',
      });
    } finally {
      await app.close();
    }
  });
  it('enforces the new numeric pairing attempt budget before redemption', async () => {
    const app = buildApp(testConfig);
    try {
      const unused = app.sessions.create();
      for (let remaining = 0; remaining < 5; remaining++) {
        const rejected = await app.inject({
          method: 'POST',
          url: API_PATHS.pair,
          payload: { version: PROTOCOL_VERSION, pairingCode: 'invalid' },
        });
        expect(rejected.statusCode).toBe(404);
        expect(rejected.json().error.code).toBe('PAIRING_UNAVAILABLE');
      }
      const limited = await app.inject({
        method: 'POST',
        url: API_PATHS.pair,
        payload: { version: PROTOCOL_VERSION, pairingCode: unused.pairingCode },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.headers['retry-after']).toBeDefined();
      expect(app.sessions.pair(unused.pairingCode).sessionId).toBe(unused.sessionId);
    } finally {
      await app.close();
    }
  });
  it('creates and pairs a session using shared response contracts without caching', async () => {
    const app = buildApp(testConfig);
    try {
      const create = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: PROTOCOL_VERSION, intent: 'pair' },
      });
      expect(create.statusCode).toBe(201);
      expect(create.headers['cache-control']).toBe('no-store');
      const capture = createSessionResponseSchema.parse(create.json());
      const pair = await app.inject({
        method: 'POST',
        url: API_PATHS.pair,
        payload: { version: PROTOCOL_VERSION, pairingCode: capture.pairingCode },
      });
      expect(pair.statusCode).toBe(200);
      expect(pair.headers['cache-control']).toBe('no-store');
      const viewer = pairSessionResponseSchema.parse(pair.json());
      expect(viewer.sessionId).toBe(capture.sessionId);
      const replay = await app.inject({
        method: 'POST',
        url: API_PATHS.pair,
        payload: { version: PROTOCOL_VERSION, pairingCode: capture.pairingCode },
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
        payload: { version: PROTOCOL_VERSION, intent: 'pair' },
      };
      for (const blocked of ['https://untrusted.example', 'null', 'http://127.0.0.1:9999']) {
        const response = await app.inject({ ...create, headers: { origin: blocked } });
        expect(response.statusCode).toBe(403);
        expect(response.json().error.code).toBe('FORBIDDEN');
      }
      // Requests denied by their browser origin must leave the admission budget available.
      for (let count = 0; count < 10; count++) {
        const response = await app.inject({
          ...create,
          headers: { origin: 'https://untrusted.example' },
        });
        expect(response.statusCode).toBe(403);
      }
      expect(app.sessions.size).toBe(0);
      const allowed = await app.inject({ ...create, headers: { origin: extensionOrigin } });
      expect(allowed.statusCode).toBe(201);
      const capture = createSessionResponseSchema.parse(allowed.json());
      const pair = {
        method: 'POST' as const,
        url: API_PATHS.pair,
        payload: { version: PROTOCOL_VERSION, pairingCode: capture.pairingCode },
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
        { version: PROTOCOL_VERSION, intent: 'wrong' },
        { version: PROTOCOL_VERSION, intent: 'pair', role: 'viewer' },
      ]) {
        const result = await app.inject({ method: 'POST', url: API_PATHS.sessions, payload });
        expect(result.statusCode).toBe(400);
      }
      const wrongVersion = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: 1, intent: 'pair' },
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
          payload: { version: PROTOCOL_VERSION },
        });
        expect(response.statusCode).toBe(400);
      }
      const limited = await app.inject({
        method: 'POST',
        url: API_PATHS.sessions,
        payload: { version: PROTOCOL_VERSION, intent: 'pair' },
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
