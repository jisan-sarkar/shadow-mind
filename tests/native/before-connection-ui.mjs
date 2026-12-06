import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium, expect } from '@playwright/test';

const reference = await readFile('tests/native/fixtures/v617-approved-html.txt', 'utf8');
assert.equal(
  createHash('sha256').update(reference).digest('hex'),
  '5a132da1fc6c8c5d9945f0da9bf15c7a14ac8b7fd65d7b8a9a0fa81b2d79f72d',
  'The frozen reference must not be edited',
);
const styles = reference.match(/<style>([\s\S]*?)<\/style>/)?.[1];
assert(styles, 'Missing reference stylesheet');
const port = 4179;
const fixture = `http://127.0.0.1:${port}/tests/fixtures/before-connection.html`;
const shots = process.env.SHADOW_MIND_UI_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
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

const results = [];
const failures = [];
const pageErrors = [];
const states = [
  ['ready', 'idle'],
  ['setup', 'setup'],
  ['checking', 'checking'],
  ['offline', 'failed'],
  ['ai-unavailable', 'ai-unavailable'],
  ['details', 'idle'],
  ['profiles', 'idle'],
  ['selected-software', 'idle'],
  ['custom-profile', 'idle'],
  ['custom-list', 'idle'],
  ['setup-details', 'setup'],
  ['checking-details', 'checking'],
  ['offline-details', 'failed'],
  ['ai-unavailable-details', 'ai-unavailable'],
  ['selected-interview', 'idle'],
  ['selected-meetings', 'idle'],
  ['selected-learning', 'idle'],
  ['selected-presentations', 'idle'],
];
const selectors = [
  ['.popup-frame', '.pre-session'],
  ['.batch02-header', '.pre-header'],
  ['.brand-mark', '.pre-brand-mark'],
  ['.brand-name', '.pre-brand strong'],
  ['.batch02-status', '.pre-status'],
  ['.batch02-details', '.pre-details'],
  ['.batch02-content', '.pre-content'],
  ['.idle-copy h2', '.pre-heading h2'],
  ['.idle-copy .section-copy', '.pre-heading p'],
  ['.profile-label-row label', '.pre-profile-label label'],
  ['.profile-manage', '.pre-manage'],
  ['.batch02-select', '.pre-select'],
  ['.batch02-options', '.pre-options'],
  ['.batch02-option[aria-selected=true]', '.pre-option[aria-selected=true]'],
  ['.profile-helper', '.pre-helper'],
  ['.batch02-setup-note', '.pre-setup-note'],
  ['.batch02-error', '.pre-error'],
  ['.batch02-checking', '.pre-checking'],
  ['.batch02-spinner', '.pre-spinner'],
  ['.batch02-progress', '.pre-progress'],
  ['.batch02-actions .primary', '.pre-actions .primary'],
  ['.batch02-secondary', '.pre-secondary'],
];
const keys = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'color',
  'backgroundColor',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'scrollbarWidth',
  'padding',
  'margin',
  'gap',
  'width',
  'height',
];
async function inspect(locator, root) {
  if (!(await locator.count()) || !(await locator.first().isVisible())) return null;
  const origin = await root.boundingBox();
  const rect = await locator.first().boundingBox();
  const properties = await locator.first().evaluate((element, keys) => {
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return Object.fromEntries(keys.map((key) => [key, style[key]]));
  }, keys);
  return {
    bounds: [rect.x - origin.x, rect.y - origin.y, rect.width, rect.height],
    properties,
  };
}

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
  // Fixed software rasterization for both screenshots; no pixel tolerance.
  browser = await chromium.launch({ args: ['--disable-gpu', '--disable-skia-runtime-opts'] });
  const environment = {
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  };
  const original = await browser.newPage(environment);
  const approved = await browser.newPage(environment);
  const actual = await browser.newPage(environment);
  const captured = await browser.newPage(environment);
  for (const page of [original, approved, actual, captured]) {
    page.on('pageerror', (error) => pageErrors.push(error.message));
  }
  await original.setContent(reference);
  await actual.goto(fixture);
  // Keep this locator valid while its review-only container is hidden for screenshots.
  const control = actual.locator('section[aria-label="Fixture controls"]');
  const popup = actual.locator('.pre-session');
  const frame = approved.locator('.popup-frame');
  const candidateFrame = captured.locator('.pre-session');
  await expect(popup.getByRole('heading', { name: 'Start a session' })).toBeVisible();

  for (const width of [420, 320]) {
    const viewport = { width: width === 420 ? 1440 : 344, height: 1000 };
    for (const page of [original, approved, actual, captured]) await page.setViewportSize(viewport);
    await actual.evaluate((width) => {
      globalThis.document.body.style.width = width + 'px';
    }, width);
    for (const [state, referenceState] of states) {
      await actual.reload();
      await actual.evaluate((width) => {
        globalThis.document.body.style.width = width + 'px';
      }, width);
      const fixtureState =
        referenceState === 'idle'
          ? 'ready'
          : referenceState === 'failed'
            ? 'offline'
            : referenceState;
      await control.getByRole('button', { name: fixtureState, exact: true }).click();
      await original.evaluate((state) => {
        // The immutable prototype's existing review controls drive its own render functions.
        globalThis.eval(
          "hasProfiles=false;customProfiles=[];lastProfile='general';profileChoice='general'",
        );
        globalThis.previewPopupState(state);
      }, referenceState);

      if (state === 'details' || state.endsWith('-details')) {
        await popup.locator('.pre-status').click();
        await original.evaluate(() => globalThis.batch02Toggle('Details'));
      } else if (state === 'menu') {
        await popup.getByRole('button', { name: 'More actions' }).click();
        await original.evaluate(() => globalThis.batch02Toggle('Menu'));
      } else if (state === 'profiles') {
        await popup.locator('.pre-select').click();
        await original.evaluate(() => globalThis.batch02Toggle('Options'));
      } else if (state.startsWith('selected-')) {
        const id = state.slice('selected-'.length);
        const name = await original.evaluate((id) => globalThis.profileInfo(id).name, id);
        await popup.locator('.pre-select').click();
        await popup.getByRole('option', { name, exact: true }).click();
        await original.evaluate((id) => globalThis.batch02Choose(id), id);
      } else if (state === 'custom-profile' || state === 'custom-list') {
        await control.getByRole('button', { name: 'Toggle custom profile' }).click();
        await popup.locator('.pre-select').click();
        await original.evaluate(() => {
          globalThis.eval(
            "customProfiles=[{id:'custom-fixture',name:'Example profile',description:'Synthetic custom context.',instructions:''}]",
          );
          globalThis.renderPopup();
        });
        if (state === 'custom-profile') {
          await popup.getByRole('option', { name: 'Example profile' }).click();
          await original.evaluate(() => globalThis.batch02Choose('custom-fixture'));
        } else {
          await original.evaluate(() => globalThis.batch02Toggle('Options'));
        }
      }

      // Extract the actual rendered reference element, excluding its review wrapper.
      const html = await original.locator('.popup-frame').evaluate((element) => element.outerHTML);
      // Both captures use a fresh document shell. Preserve the complete rendered DOM
      // and stylesheet cascade from the real React component; do not alter its paint.
      const shell = (content, css) =>
        `<!doctype html><html lang="en" data-theme="dark" data-popup-tab><head>
          <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
          <style>${css}
            body { margin: 0 !important; background: var(--bg) !important; width: ${width}px !important; }
          </style></head><body><div id="root">${content}</div></body></html>`;
      await approved.setContent(shell(html, styles));
      // Review controls are outside the product. Remove their layout from the capture
      // without altering the actual component or its production styles.
      await control.evaluate((element) => {
        element.hidden = true;
      });
      for (const page of [approved, actual]) {
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        await page.evaluate(() => {
          globalThis.document.activeElement?.blur();
          globalThis.scrollTo(0, 0);
        });
        await page.evaluate(
          () =>
            new Promise((done) =>
              globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
            ),
        );
      }
      await actual.locator('.pre-session').evaluate((element) => {
        element.scrollTop = 0;
      });
      const candidate = await actual.evaluate(() => ({
        html: globalThis.document.querySelector('.pre-session').outerHTML,
        // Preserve Vite's injected stylesheet source, not CSSOM's serialization.
        // CSSOM can discard variable-dependent shorthand declarations (the spinner
        // border is one example). Fail explicitly if the fixture starts loading
        // CSS from a source that cannot be reproduced by this capture method.
        css: Array.from(globalThis.document.styleSheets)
          .map((sheet) => {
            if (sheet.ownerNode?.nodeName !== 'STYLE') {
              throw new Error('Expected an inline fixture stylesheet');
            }
            return sheet.ownerNode.textContent;
          })
          .join('\n'),
      }));
      await captured.setContent(shell(candidate.html, candidate.css));
      await captured.mouse.move(viewport.width - 1, viewport.height - 1);
      // Verify that the static capture retains the live component's measured geometry
      // and styles, rather than masking a rendering discrepancy.
      const differences = [];
      for (const [a, b] of selectors) {
        const left = await inspect(approved.locator(a), frame);
        const right = await inspect(actual.locator(b), popup);
        const capturedRight = await inspect(captured.locator(b), candidateFrame);
        if (JSON.stringify(right) !== JSON.stringify(capturedRight))
          differences.push({ selector: b, live: right, captured: capturedRight });
        if (left === null && right === null) continue;
        if (JSON.stringify(left) !== JSON.stringify(right))
          differences.push({ selector: a, reference: left, actual: right });
      }
      const scrollbar = (locator) =>
        locator.evaluate((element) => globalThis.getComputedStyle(element).scrollbarColor);
      const [referenceScrollbar, actualScrollbar] = await Promise.all([
        scrollbar(frame),
        scrollbar(popup),
      ]);
      if (referenceScrollbar !== actualScrollbar)
        differences.push({ referenceScrollbar, actualScrollbar });
      const prefix = `v617-before-connection-${state}-${width}`;
      const images = await Promise.all(
        [frame, candidateFrame].map((locator, index) =>
          locator.screenshot({
            animations: 'disabled',
            caret: 'hide',
            ...(shots
              ? { path: resolve(shots, prefix + (index ? '-actual.png' : '-reference.png')) }
              : {}),
          }),
        ),
      );
      const pixelMatch = images[0].equals(images[1]);
      // Retain a direct live screenshot as additional evidence, not a masked image.
      if (shots)
        await popup.screenshot({
          animations: 'disabled',
          caret: 'hide',
          path: resolve(shots, prefix + '-live.png'),
        });
      await control.evaluate((element) => {
        element.hidden = false;
      });
      results.push({ width, state, pixelMatch, differences });
      if (!pixelMatch || differences.length)
        failures.push(
          prefix +
            ': ' +
            differences.length +
            ' geometry/style differences; pixel match: ' +
            pixelMatch,
        );
    }
  }

  await actual.setViewportSize({ width: 320, height: 900 });
  await actual.reload();
  await control.getByRole('button', { name: 'ready', exact: true }).click();
  const trigger = popup.locator('.pre-select');
  const list = popup.getByRole('listbox', { name: 'Context profile' });
  await trigger.focus();
  await actual.keyboard.press('ArrowDown');
  await expect(list).toBeVisible();
  await expect(list.getByRole('option', { name: 'General assistance' })).toBeFocused();
  await actual.keyboard.press('End');
  await expect(list.getByRole('option', { name: 'Presentations & Q&A' })).toBeFocused();
  await actual.keyboard.press('Home');
  await actual.keyboard.press('s');
  await expect(list.getByRole('option', { name: 'Software development' })).toBeFocused();
  await actual.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText('Software development');
  await expect(popup.locator('.pre-helper')).toContainText(
    'Coding, debugging and technical discussions.',
  );
  await popup.getByRole('button', { name: 'Create session' }).click();
  await expect(actual.locator('output')).toHaveText('Create: software');
  await trigger.click();
  await actual.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(trigger).toBeFocused();
  await popup.getByRole('button', { name: 'Ready. View readiness details' }).click();
  await expect(popup.locator('.pre-details')).toBeVisible();
  await popup.getByRole('button', { name: 'More actions' }).click();
  await expect(popup.locator('.pre-details')).toBeHidden();
  await expect(popup.locator('.sm-more-menu button')).toHaveText(['Share session', 'Session history', 'Keyboard shortcuts']);
  await popup.getByRole('button', { name: 'Session history' }).click();
  await expect(actual.locator('output')).toHaveText('Session history');
  await expect(popup.locator('.sm-more-menu')).toBeHidden();
  for (const action of ['Share session', 'Keyboard shortcuts']) {
    await popup.getByRole('button', { name: 'More actions' }).click();
    await popup.getByRole('button', { name: action, exact: true }).click();
    await expect(actual.locator('output')).toHaveText(action);
    await expect(popup.locator('.sm-more-menu')).toBeHidden();
  }
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(popup.locator('.sm-settings-menu button')).toHaveText(['AI Configuration', 'AI Behavior', 'Appearance', 'Privacy & Permissions']);
  await expect(popup.locator('.sm-more-menu')).toBeHidden();
  await actual.keyboard.press('Escape');
  await expect(popup.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await popup.getByRole('button', { name: 'AI Configuration', exact: true }).click();
  await expect(actual.locator('output')).toHaveText('Settings');
  for (const action of ['Manage profiles', 'Open Web Companion']) {
    await popup.getByRole('button', { name: action, exact: true }).click();
    await expect(actual.locator('output')).toHaveText(action);
  }
  await trigger.click();
  await actual.keyboard.press('Tab');
  await expect(list).toBeHidden();
  await trigger.click();
  await popup.getByRole('heading', { name: 'Start a session' }).click();
  await expect(list).toBeHidden();
  await control.getByRole('button', { name: 'Toggle custom profile' }).click();
  await trigger.click();
  await expect(list.getByText('Your profiles', { exact: true })).toBeVisible();
  await actual.keyboard.press('End');
  await expect(list.getByRole('option', { name: 'Example profile' })).toBeFocused();
  await actual.keyboard.press('Space');
  await expect(trigger).toContainText('Example profile');
  await control.getByRole('button', { name: 'setup', exact: true }).click();
  await popup.getByRole('button', { name: 'Configure AI' }).click();
  await expect(actual.locator('output')).toHaveText('Configure AI');
  await control.getByRole('button', { name: 'offline', exact: true }).click();
  await popup.getByRole('button', { name: 'Retry connection' }).click();
  await expect(popup.getByRole('heading', { name: 'Checking connection…' })).toBeVisible();
  await expect(popup.getByRole('button', { name: 'Create session' })).toHaveCount(0);
  log('Batch 02 state and interaction checks executed:', results.length);
  log('Batch 02 parity discrepancies:', failures);
  assert.deepEqual(pageErrors, []);
  assert.equal(failures.length, 0, failures.join('\n'));
} finally {
  if (shots) {
    await writeFile(
      resolve(shots, 'v617-before-connection-measurements.json'),
      JSON.stringify({ results, failures, pageErrors }, null, 2),
    );
  }
  await browser?.close();
  vite.kill();
}
