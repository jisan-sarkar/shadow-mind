import { afterEach, expect, it, vi } from 'vitest';
import { API_PATHS } from '@shadow-mind/shared';
import { checkServerHealth, SERVER_URL } from '../lib/api';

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

  vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ status: 'ok' }])));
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
