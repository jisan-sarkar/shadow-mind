import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

test('retains, summarizes, exports and searches an authorized session and displays usage', async ({
  page,
  context,
  request,
}) => {
  const credential = randomBytes(32).toString('hex');
  const access = await request.post('/api/history/access', {
    headers: {
      origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      authorization: `Bearer ${credential}`,
    },
    data: {},
  });
  expect(access.ok()).toBe(true);
  const { ticket } = (await access.json()) as { ticket: string };
  await page.goto('/history#' + ticket);
  await page.getByRole('link', { name: 'Data settings' }).click();
  await expect(page).toHaveURL(/\/settings\?section=data$/);
  await page.getByLabel('Session history').selectOption('7');
  await page.getByLabel('Usage records').selectOption('7');
  await page.getByLabel('Retain finalized transcripts').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  await expect(page.getByText('Usage limits and model routing')).toHaveCount(0);
  await page.getByRole('link', { name: 'Usage', exact: true }).click();
  await page.getByRole('link', { name: 'Usage settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Usage settings' })).toBeVisible();
  await expect(page.getByLabel('Session history')).toHaveCount(0);
  await page.getByText('Usage limits and model routing', { exact: true }).click();
  await page.getByLabel('Requests per session').fill('20');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();

  const issued = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  expect(await sendCapture(capture, { type: 'history.attach', credential })).toMatchObject({
    type: 'ack',
  });
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await pairViewer(page, issued.pairingCode);
  const ask = page.getByRole('form', { name: 'Ask AI' });
  await ask.getByRole('textbox').fill('Explain OrchidCache বাংলা retries.');
  await ask.getByRole('checkbox').check();
  await ask.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Completed draft.')).toBeVisible();
  await endViewer(page);
  await page.getByRole('link', { name: 'Session history' }).click();
  await page.getByRole('searchbox', { name: 'Search sessions' }).fill('বাংলা');
  await page.getByRole('link', { name: 'Explain OrchidCache বাংলা retries.' }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Explain OrchidCache বাংলা retries.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Summary', exact: true }).click();
  await page.getByRole('button', { name: 'Generate Summary' }).click();
  await expect(page.getByText('The synthetic session used the OrchidCache example.')).toBeVisible();
  await page.getByText('Export', { exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download' }).click();
  expect((await download).suggestedFilename()).toMatch(/-session\.md$/);
  await page.getByRole('link', { name: 'Session usage' }).click();
  await expect(page.getByRole('heading', { name: 'Requests by day' })).toBeVisible();
  await expect(page.getByText('Unknown', { exact: true }).first()).toBeVisible();
  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  if (shots) await page.screenshot({ path: resolve(shots, 'phase7-usage.png'), fullPage: true });
  await page.getByRole('link', { name: 'History', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Explain OrchidCache বাংলা retries.' }),
  ).toBeVisible();
  if (shots) await page.screenshot({ path: resolve(shots, 'phase7-history.png'), fullPage: true });
  await page.getByRole('checkbox', { name: /Select Explain OrchidCache/ }).check();
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete selected' }).click();
  await expect(page.getByText(/No matching sessions/)).toBeVisible();
});
