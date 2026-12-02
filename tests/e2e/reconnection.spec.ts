import { expect, test } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

test('capture disconnect pauses server state and reauthentication does not resume it', async ({
  page,
  context,
  request,
}) => {
  const session = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, session.token);
  await pairViewer(page, session.pairingCode);
  await sendCapture(capture, {
    type: 'capture.state',
    state: 'active',
    source: 'selection',
    authorizedUse: true,
  });
  await expect(page.getByText('Capture: active', { exact: true })).toBeVisible();
  await capture.close();
  await expect(page.getByText('Capture: paused', { exact: true })).toBeVisible();
  const reconnected = await context.newPage();
  expect(await openCapture(reconnected, session.token)).toMatchObject({
    type: 'auth.ok',
    snapshot: { captureState: 'paused' },
  });
  await expect(page.getByText('Capture: paused', { exact: true })).toBeVisible();
  await endViewer(page);
});

test('viewer disconnect hides content until explicit reconnect restores the snapshot', async ({
  page,
  request,
}) => {
  const session = await createCapture(request);
  // Instrument only the synthetic test page's own session socket; no payloads are recorded.
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(url, location.href).pathname === '/ws') {
          (window as Window & { testViewerSocket?: WebSocket }).testViewerSocket = this;
        }
      }
    };
  });
  await pairViewer(page, session.pairingCode);
  await page.getByLabel('Practice question').fill('Synthetic reconnect question');
  await page.getByRole('button', { name: 'Ask for guidance' }).click();
  await expect(page.getByText('Synthetic practice feedback.', { exact: true })).toBeVisible();
  await page.evaluate(() =>
    (window as Window & { testViewerSocket?: WebSocket }).testViewerSocket?.close(),
  );
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  await expect(page.getByText('Synthetic reconnect question', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic practice feedback.', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic reconnect question', { exact: true })).toHaveCount(1);
  await endViewer(page);
});
