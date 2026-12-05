import { spawn } from 'node:child_process';
import { log } from 'node:console';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium, expect } from '@playwright/test';

const port = 4178;
const base = `http://127.0.0.1:${port}`;
const fixture = base + '/tests/fixtures/session-ready.html';
const shots = process.env.SHADOW_MIND_UI_SHOTS;
const vite = spawn(
  process.execPath,
  [
    resolve('apps/extension/node_modules/vite/bin/vite.js'),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  { cwd: resolve('apps/extension'), stdio: 'inherit' },
);
let browser;
try {
  await expect
    .poll(
      async () => {
        if (vite.exitCode !== null) throw new Error('UI fixture server exited');
        return globalThis
          .fetch(fixture)
          .then((response) => response.ok)
          .catch(() => false);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  browser = await chromium.launch(
    process.env.SHADOW_MIND_NATIVE_EXECUTABLE
      ? { executablePath: process.env.SHADOW_MIND_NATIVE_EXECUTABLE }
      : {},
  );
  const context = await browser.newContext({
    viewport: { width: 420, height: 850 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  await page.goto(fixture);
  const popup = page.locator('main');
  const controls = page.getByRole('region', { name: 'Fixture controls' });
  const heading = popup.getByRole('heading', { name: 'Session ready', exact: true });
  await expect(heading).toBeVisible();
  if (shots) await mkdir(shots, { recursive: true });
  async function shot(locator, name) {
    if (shots) await locator.screenshot({ path: resolve(shots, name + '.png') });
  }

  // Measure directly against V6.17's approved dimensions in the same popup states.
  for (const width of [420, 320]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(popup).toHaveCSS('width', width + 'px');
    await expect(popup.locator('.pre-header')).toHaveCSS('height', '56px');
    await expect(popup.locator('.v617-qr > svg')).toHaveCSS(
      'width',
      width === 420 ? '144px' : '132px',
    );
    await expect(popup.getByRole('button', { name: 'Open overlay' })).toHaveCSS('height', '42px');
    await expect(popup.getByRole('button', { name: 'Open Web Companion' })).toHaveCSS(
      'height',
      '42px',
    );
    await expect
      .poll(() =>
        popup.evaluate((element) => {
          const { scrollWidth, clientWidth } = element;
          return scrollWidth - clientWidth;
        }),
      )
      .toBeLessThanOrEqual(1);
    const bounds = await popup.boundingBox();
    log('V6.17 Session Ready fixture bounds', width, bounds);
    await shot(popup, 'v617-session-ready-' + width);
  }

  await page.setViewportSize({ width: 420, height: 850 });
  await popup.getByRole('button', { name: 'Hide QR code' }).click();
  await expect(popup.locator('.v617-qr')).toBeHidden();
  await expect(popup.getByRole('button', { name: 'Show QR code' })).toBeFocused();
  await popup.getByRole('button', { name: 'Show QR code' }).click();
  await expect(popup.locator('.v617-qr')).toBeVisible();
  await popup.getByText('Show full link', { exact: true }).click();
  await expect(popup.getByLabel('Session invitation URL')).toHaveValue(
    'https://example.invalid/join/ui-fixture',
  );
  await popup.getByRole('button', { name: 'Copy session link' }).click();
  await expect(popup.getByText('Session link copied.')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => globalThis.navigator.clipboard.readText()))
    .toBe('https://example.invalid/join/ui-fixture');
  await shot(popup, 'v617-session-ready-expanded');
  await controls.getByRole('button', { name: 'Show share dialog' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share session' });
  await expect(dialog).toBeVisible();
  await shot(dialog, 'v617-share-dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await controls.getByRole('button', { name: 'creating', exact: true }).click();
  await expect(popup.getByRole('heading', { name: 'Creating session…' })).toBeVisible();
  await shot(popup, 'v617-creating-session');
  await popup.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(heading).toBeVisible();
  await controls.getByRole('button', { name: 'failed', exact: true }).click();
  await expect(popup.getByRole('heading', { name: 'Couldn’t create session' })).toBeVisible();
  await shot(popup, 'v617-session-failed');
  await popup.getByRole('button', { name: 'Try again' }).click();
  await expect(popup.getByRole('heading', { name: 'Creating session…' })).toBeVisible();
  log('V6.17 isolated session UI checks passed');
} finally {
  await browser?.close();
  vite.kill();
}
