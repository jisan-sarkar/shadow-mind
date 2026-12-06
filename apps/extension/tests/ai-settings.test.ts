import { afterEach, expect, it, vi } from 'vitest';
import { changeAiSettings, readAiCapabilities, readAiSettings } from '../lib/ai-settings';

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

it.each([
  [
    { error: { code: 'RATE_LIMITED', retryable: true } },
    'Too many backend settings requests',
  ],
  [{ reason: 'rate-limit' }, 'A request limit was reached at the AI provider'],
])('distinguishes backend and provider throttling: %j', async (body, message) => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status: 429 })));
  await expect(
    changeAiSettings('synthetic-admin-token', {
      action: 'test',
      revision: 0,
      primary: 'groq',
      speech: null,
    }),
  ).rejects.toThrow(message);
});
