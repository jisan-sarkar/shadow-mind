import { afterEach, expect, it, vi } from 'vitest';
import { API_PATHS, PROTOCOL_VERSION } from '@shadow-mind/shared';
import { checkServerHealth, createSession, SERVER_URL } from '../lib/api';

afterEach(() => vi.unstubAllGlobals());

it('reports a reachable backend only for a successful health response', async () => {
  const fetch = vi.fn(async () => Response.json({ status: 'ok' }));
  vi.stubGlobal('fetch', fetch);

  await expect(checkServerHealth()).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledWith(
    new URL(API_PATHS.health, SERVER_URL),
    expect.objectContaining({
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    }),
  );
});

it('reports non-success and invalid health responses as unavailable', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ status: 'ok' }, { status: 503 })),
  );
  await expect(checkServerHealth()).resolves.toBe(false);

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ status: 'warming-up' })),
  );
  await expect(checkServerHealth()).resolves.toBe(false);

  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([{ status: 'ok' }])),
  );
  await expect(checkServerHealth()).resolves.toBe(false);
});

it('reports a network failure as unavailable without exposing fetch errors', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('synthetic network failure');
    }),
  );
  await expect(checkServerHealth()).resolves.toBe(false);
});

it('preserves the server protocol mismatch without exposing response details', async () => {
  const fetch = vi.fn(async () =>
    Response.json({ error: { code: 'UNSUPPORTED_VERSION', retryable: false } }, { status: 400 }),
  );
  vi.stubGlobal('fetch', fetch);
  await expect(createSession(new AbortController().signal)).rejects.toThrow('UNSUPPORTED_VERSION');
  expect(fetch).toHaveBeenCalledWith(
    SERVER_URL + API_PATHS.sessions,
    expect.objectContaining({
      body: JSON.stringify({ version: PROTOCOL_VERSION, intent: 'pair' }),
    }),
  );
});

it('preserves a structured usage limit instead of reporting transient throttling', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({ error: { code: 'USAGE_LIMIT', retryable: false } }, { status: 429 }),
    ),
  );
  await expect(createSession(new AbortController().signal)).rejects.toThrow('USAGE_LIMIT');
});

it('retains status-based fallback for non-JSON proxy errors', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('Proxy error', { status: 429 })),
  );
  await expect(createSession(new AbortController().signal)).rejects.toThrow('RATE_LIMITED');
});
