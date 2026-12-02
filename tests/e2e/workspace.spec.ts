import { expect, test } from '@playwright/test';
import { createCapture, openCapture, pairViewer, sendCapture } from './support/session';

test('follows captions received while the mobile transcript is hidden', async ({
  page,
  request,
  context,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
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
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await page.getByRole('checkbox', { name: 'Follow latest' }).check();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  for (let index = 0; index < 12; index++) {
    expect(
      await sendCapture(capture, {
        type: 'input.caption',
        utteranceId: crypto.randomUUID(),
        text: `Synthetic caption ${index}`,
        final: true,
      }),
    ).toMatchObject({ type: 'ack' });
  }
  await page.getByRole('button', { name: 'Transcript', exact: true }).press('Enter');
  const entries = page.getByRole('region', { name: 'Transcript entries' });
  await expect(entries.getByText('Synthetic caption 11')).toBeInViewport();
  await expect(entries).toMatchAriaSnapshot('- region "Transcript entries"');
  await expect
    .poll(() =>
      entries.evaluate((panel) =>
        Math.round(panel.scrollHeight - panel.clientHeight - panel.scrollTop),
      ),
    )
    .toBe(0);
});

test('offers manual copying when the Clipboard API is missing or denies access', async ({
  page,
  request,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }),
  );
  const session = await createCapture(request);
  await pairViewer(page, session.pairingCode);
  await page.getByLabel('Practice question').fill('Synthetic clipboard fixture');
  await page.getByRole('button', { name: 'Ask for guidance' }).click();
  const copy = page.getByRole('button', { name: 'Copy code' });
  await copy.click();
  await expect(page.getByText('Select the code to copy it.')).toBeVisible();

  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.resolve() },
      configurable: true,
    }),
  );
  await copy.click();
  await expect(page.getByText('Code copied.')).toBeVisible();

  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) },
      configurable: true,
    }),
  );
  await copy.click();
  await expect(page.getByText('Select the code to copy it.')).toBeVisible();
});

test('keeps pairing and the desktop workspace usable from the keyboard', async ({
  page,
  request,
}) => {
  const session = await createCapture(request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Session mode')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Tab');
  const input = page.getByLabel('Pairing code');
  await expect(input).toBeFocused();
  await page.keyboard.type('000000');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Unable to pair.', { exact: false })).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type(session.pairingCode);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Practice workspace' })).toBeVisible();
  await expect(page.getByRole('main')).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Practice question' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Transcript entries' })).toBeVisible();
});
