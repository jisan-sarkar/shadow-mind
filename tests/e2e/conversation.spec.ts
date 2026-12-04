import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

test('updates interim captions in place and offers the completed question in On-demand mode', async ({
  page,
  context,
  request,
}) => {
  const issued = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  await page.goto('/live');
  await pairViewer(page, issued.pairingCode);
  await sendCapture(capture, { type: 'live.enable', authorizedUse: true });
  const activation = crypto.randomUUID();
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      source: 'captions',
      state: 'active',
      authorizedUse: true,
      activation,
    }),
  ).toMatchObject({ type: 'ack' });
  await page.getByRole('combobox', { name: 'Answer mode', exact: true }).selectOption('on-demand');
  await expect(page.getByRole('button', { name: 'Generate Answer', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  const feed = page.getByRole('region', { name: 'Transcript entries' });
  const utteranceId = crypto.randomUUID();
  const update = (text: string, final: boolean) =>
    sendCapture(capture, {
      type: 'input.caption',
      automatic: true,
      activation,
      utteranceId,
      final,
      text,
    });
  expect(await update('How do HTTP caches', false)).toMatchObject({ type: 'ack' });
  await expect(feed).toContainText('Interim');
  await expect(feed).toContainText('How do HTTP caches');
  expect(await update('How do HTTP caches revalidate stale entries?', true)).toMatchObject({
    type: 'ack',
  });
  await expect(feed.getByRole('listitem')).toHaveCount(1);
  await expect(feed).toContainText('Unknown speaker');
  await expect(feed).toContainText('Meeting captions');
  await expect(feed).toContainText('Question');
  await expect(feed).not.toContainText('Interim');
  await expect(page.getByText('Latest question')).toBeVisible();

  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  if (shots) await page.screenshot({ path: resolve(shots, 'phase5-companion.png') });
  await page.getByRole('button', { name: 'Answers', exact: true }).click();
  await expect(page.getByRole('article')).toHaveCount(0);
  await page.getByRole('button', { name: 'Generate Answer', exact: true }).click();
  await expect(
    page.getByRole('article', { name: 'How do HTTP caches revalidate stale entries?' }),
  ).toContainText('Completed draft.');
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(feed.getByRole('listitem')).toHaveCount(1);
  await endViewer(page);
});
