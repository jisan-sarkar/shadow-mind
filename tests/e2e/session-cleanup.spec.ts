import { expect, test } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

test('ending a session revokes capture credentials and clears viewer content', async ({
  page,
  context,
  request,
}) => {
  const session = await createCapture(request);
  await pairViewer(page, session.pairingCode);
  await page.getByLabel('Practice question').fill('Temporary synthetic question');
  await page.getByRole('button', { name: 'Ask for guidance' }).click();
  await expect(page.getByText('Synthetic practice feedback.', { exact: true })).toBeVisible();
  await endViewer(page);
  await expect(page.getByText('Temporary synthetic question', { exact: true })).toHaveCount(0);
  const capture = await context.newPage();
  expect(await openCapture(capture, session.token)).toMatchObject({
    type: 'error',
    error: { code: 'UNAUTHENTICATED' },
  });
});

test('refresh does not persist viewer credentials or session contents', async ({
  page,
  context,
  request,
}) => {
  const session = await createCapture(request);
  await pairViewer(page, session.pairingCode);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
  const persisted = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect(persisted.session).toEqual([]);
  expect(persisted.local.every((key) => key === 'shadow-mind.theme')).toBe(true);
  const capture = await context.newPage();
  expect(await openCapture(capture, session.token)).toMatchObject({ type: 'auth.ok' });
  expect(await sendCapture(capture, { type: 'session.end' })).toMatchObject({ type: 'ack' });
});

test('leaving a paired manual workspace through browser history clears the viewer', async ({
  page,
  request,
}) => {
  const seeded = await request.post('/api/test/live-session');
  expect(seeded.status()).toBe(201);
  const { pairingCode } = (await seeded.json()) as { pairingCode: string };
  await pairViewer(page, pairingCode);
  await page.goBack();
  await expect(page.getByLabel('Pairing code')).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
});
