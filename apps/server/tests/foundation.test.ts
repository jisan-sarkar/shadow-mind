import { apiErrorResponseSchema, API_PATHS, healthResponseSchema } from '@shadow-mind/shared';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';
import { closeWithDeadline } from '../src/lib/shutdown.js';

describe('server configuration', () => {
  it('uses local-safe defaults', () => {
    expect(loadConfig({})).toEqual({
      ai: null,
      managed: null,
      customEndpoint: null,
      environmentKeys: [],
      aiPolicy: { enabled: false, media: false, live: false, vision: false, timeoutMs: 30000 },
      wsAllowedOrigins: [
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        'http://localhost:8080',
        'http://127.0.0.1:8080',
      ],
      host: '127.0.0.1',
      port: 3000,
      nodeEnv: 'development',
      logLevel: 'info',
      shutdownTimeoutMs: 10000,
      knowledgeDirectory: join(homedir(), '.shadow-mind', 'knowledge'),
    });
  });

  it('parses explicit environment settings', () => {
    expect(
      loadConfig({ PORT: '8080', LOG_LEVEL: 'warn', SHUTDOWN_TIMEOUT_MS: '5000' }),
    ).toMatchObject({ port: 8080, logLevel: 'warn', shutdownTimeoutMs: 5000 });
  });

  it.each(['', '0', '65536', '1e3', 'secret-value'])('rejects invalid port %j', (port) => {
    expect(() => loadConfig({ PORT: port })).toThrow(/^Invalid server configuration: PORT$/);
  });

  it('rejects invalid log levels and shutdown timeouts without echoing values', () => {
    expect(() => loadConfig({ LOG_LEVEL: 'secret', SHUTDOWN_TIMEOUT_MS: '0' })).toThrow(
      /^Invalid server configuration: LOG_LEVEL, SHUTDOWN_TIMEOUT_MS$/,
    );
  });
});

describe('HTTP foundation', () => {
  let app: FastifyInstance | undefined;
  function createApp() {
    app = buildApp(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }));
    return app;
  }
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('returns liveness and protective headers with a server-generated request ID', async () => {
    const server = createApp();
    const result = await server.inject({
      method: 'GET',
      url: API_PATHS.health,
      headers: { 'request-id': 'untrusted-id' },
    });
    expect(result.statusCode).toBe(200);
    expect(healthResponseSchema.parse(result.json())).toEqual({ status: 'ok' });
    expect(result.json()).toEqual({ status: 'ok' });
    expect(result.headers['cache-control']).toBe('no-store');
    expect(result.headers['x-content-type-options']).toBe('nosniff');
    expect(result.headers['referrer-policy']).toBe('no-referrer');
    expect(result.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(result.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns a shared error envelope for unknown routes', async () => {
    const result = await createApp().inject({ method: 'GET', url: '/missing' });
    expect(result.statusCode).toBe(404);
    expect(apiErrorResponseSchema.parse(result.json()).error.code).toBe('INVALID_MESSAGE');
  });

  it('maps typed application errors', async () => {
    const server = createApp();
    server.get('/test-forbidden', async () => {
      throw new AppError('FORBIDDEN');
    });
    const result = await server.inject('/test-forbidden');
    expect(result.statusCode).toBe(403);
    expect(result.json()).toEqual({ error: { code: 'FORBIDDEN', retryable: false } });
  });

  it('does not expose raw internal error details', async () => {
    const server = createApp();
    server.get('/test-error', async () => {
      throw new Error('private-payload');
    });
    const result = await server.inject('/test-error');
    expect(result.statusCode).toBe(500);
    expect(result.json()).toEqual({ error: { code: 'INTERNAL_ERROR', retryable: false } });
    expect(result.body).not.toContain('private-payload');
  });

  it('rejects oversized JSON before the handler', async () => {
    const server = createApp();
    let called = false;
    server.post('/test-body', async () => {
      called = true;
      return { ok: true };
    });
    const result = await server.inject({
      method: 'POST',
      url: '/test-body',
      payload: { text: 'x'.repeat(16 * 1024) },
    });
    expect(result.statusCode).toBe(413);
    expect(result.json()).toEqual({ error: { code: 'PAYLOAD_TOO_LARGE', retryable: false } });
    expect(called).toBe(false);
  });

  it('rejects malformed JSON using the shared error envelope', async () => {
    const server = createApp();
    server.post('/test-json', async () => ({ ok: true }));
    const result = await server.inject({
      method: 'POST',
      url: '/test-json',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect(result.statusCode).toBe(400);
    expect(result.json()).toEqual({ error: { code: 'INVALID_MESSAGE', retryable: false } });
  });
});

describe('bounded shutdown', () => {
  it('reports a clean close', async () => {
    expect(await closeWithDeadline(async () => {}, 100)).toBe('closed');
  });
  it('reports a failed close', async () => {
    expect(
      await closeWithDeadline(async () => {
        throw new Error('private');
      }, 100),
    ).toBe('failed');
  });
  it('returns when a close operation stalls', async () => {
    expect(await closeWithDeadline(() => new Promise<void>(() => {}), 10)).toBe('timed_out');
  });
});
