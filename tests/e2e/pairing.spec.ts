import { PROTOCOL_VERSION } from '../../packages/shared/dist/index.js';
import { expect, test } from '@playwright/test';
import { createCapture, endViewer, pairViewer } from './support/session';

test('requires consent, pairs once and rejects code replay', async ({ page, request }) => {
  const capture = await createCapture(request);
  await page.goto('/');
  await page.getByLabel('Pairing code').fill(capture.pairingCode);
  await expect(page.getByRole('button', { name: 'Connect session' })).toBeDisabled();
  await pairViewer(page, capture.pairingCode);
  const replay = await request.post('/api/sessions/pair', {
    data: { version: PROTOCOL_VERSION, pairingCode: capture.pairingCode },
  });
  expect(replay.status()).toBe(404);
  expect(await replay.json()).toMatchObject({ error: { code: 'PAIRING_UNAVAILABLE' } });
  await endViewer(page);
});

test('rejects direct session navigation without a credential', async ({ page }) => {
  await page.goto('/session');
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
  await expect(page.getByLabel('Practice question')).toHaveCount(0);
});
