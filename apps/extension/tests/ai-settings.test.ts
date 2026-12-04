import { afterEach, expect, it, vi } from 'vitest';
import { readAiCapabilities, readAiSettings } from '../lib/ai-settings';

afterEach(() => vi.unstubAllGlobals());

it('uses a readable fallback for an unexpected error response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(null, { status: 502 })),
  );
  await expect(readAiSettings('synthetic-admin-token')).rejects.toThrow(
    'The backend could not update Settings. Check that it is running and try again.',
  );
});

it('rejects invalid successful replies without exposing the response body', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('<html>synthetic-private-body</html>')),
  );
  await expect(readAiCapabilities()).rejects.toThrow(
    'The backend returned an invalid AI settings response.',
  );
});
