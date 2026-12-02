import { expect, test } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

test('displays synthetic captions and explicit practice feedback independently', async ({
  page,
  context,
  request,
}) => {
  const session = await createCapture(request);
  const capture = await context.newPage();
  expect(await openCapture(capture, session.token)).toMatchObject({
    type: 'auth.ok',
    role: 'capture',
  });
  await pairViewer(page, session.pairingCode);
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      state: 'active',
      source: 'selection',
      authorizedUse: true,
    }),
  ).toMatchObject({
    type: 'ack',
  });
  expect(
    await sendCapture(capture, {
      type: 'input.caption',
      utteranceId: '00000000-0000-4000-8000-000000000001',
      text: 'Synthetic caption',
      final: true,
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(page.getByText('Synthetic caption', { exact: true })).toBeVisible();
  await expect(page.getByText('No requests yet.', { exact: false })).toBeVisible();
  await page.getByLabel('Practice question').fill('Explain synthetic indexing practice');
  await page.getByRole('button', { name: 'Ask for guidance' }).click();
  await expect(page.getByText('Synthetic practice feedback.', { exact: true })).toBeVisible();
  await expect(page.getByText('completed', { exact: true })).toBeVisible();
  await expect(page.locator('[aria-live="polite"][aria-atomic="true"]')).toHaveText(
    'Guidance is ready.',
  );
  await endViewer(page);
});

test('cancels a synthetic in-flight generation', async ({ page, request }) => {
  const session = await createCapture(request);
  await pairViewer(page, session.pairingCode);
  await page.getByLabel('Practice question').fill('Cancel this synthetic practice request');
  await page.getByRole('button', { name: 'Ask for guidance' }).click();
  const announcement = page.locator('[aria-live="polite"][aria-atomic="true"]');
  await expect(announcement).toHaveText('Generating guidance.');
  await page.getByRole('button', { name: 'Cancel generation' }).click();
  await expect(page.getByText('cancelled', { exact: true })).toBeVisible();
  await expect(announcement).toHaveText('Guidance generation cancelled.');
  await expect(page.getByRole('button', { name: 'Cancel generation' })).toHaveCount(0);
  await endViewer(page);
});
