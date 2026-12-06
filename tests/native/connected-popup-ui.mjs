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
const port = 4180;
const fixture = `http://127.0.0.1:${port}/tests/fixtures/connected-popup.html`;
const shots = process.env.SHADOW_MIND_UI_SHOTS;
if (shots) await mkdir(shots, { recursive: true });
const vite = spawn(
  process.execPath,
  [
    resolve('apps/extension/node_modules/vite/bin/vite.js'),
    '--config',
    resolve('apps/extension/tests/fixtures/connected-popup.vite.config.mjs'),
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--strictPort',
  ],
  { cwd: resolve('apps/extension'), stdio: 'inherit' },
);

const results = [];
const comparisons = [];
const failures = [];
const pageErrors = [];
const question = 'How would you explain the trade-offs of a distributed cache?';
const states = [
  'off',
  'audio',
  'video',
  'both',
  'paused',
  'on-demand',
  'detected',
  'expanded',
  'view',
  'menu',
  'manual-audio',
  'manual-captions',
  'manual-selection',
  'manual-frame',
  'manual-paused',
];
const regions = [
  ['.batch04-header', '.b04-header'],
  ['.batch04-capture', '.capture-grid'],
  ['.batch04-manual', '.b04-manual'],
  ['.mode-line', '.b04-mode-line'],
  ['.batch04-paused', '.b04-paused'],
  ['.batch04-detected', '.b04-detected'],
  ['.live-footer', '.b04-footer'],
  ['#batch04View', '[aria-label="Answer view options"]'],
  ['#batch04Menu', '.b04-popover[aria-label="More actions"]'],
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
  browser = await chromium.launch({ args: ['--disable-gpu', '--disable-skia-runtime-opts'] });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  });
  const original = await context.newPage();
  const approved = await context.newPage();
  const actual = await context.newPage();
  const captured = await context.newPage();
  for (const page of [original, approved, actual, captured])
    page.on('pageerror', (error) => pageErrors.push(error.message));
  // Freeze the preview clock before its interval handlers are installed.
  // The reference's meter initially uses deterministic fixture bars, then
  // the lifecycle tick animates them. Compare the same initial input state.
  await original.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await original.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await original.setContent(reference);
  await actual.goto(fixture);
  await expect(actual.locator('.b04-popup')).toBeVisible();
  assert.deepEqual(pageErrors, [], 'Connected fixture must initialize without browser errors');
  const control = actual.locator('section[aria-label="Fixture controls"]');
  const popup = actual.locator('.b04-popup');
  for (const width of [420, 390, 320]) {
    const viewport = { width: width === 420 ? 1440 : width + 24, height: 1000 };
    for (const page of [original, approved, actual, captured]) await page.setViewportSize(viewport);
    for (const state of states) {
      await actual.reload();
      await actual.evaluate((width) => {
        globalThis.document.body.style.width = width + 'px';
      }, width);
      const fixtureState =
        state === 'expanded' ? 'detected' : ['view', 'menu'].includes(state) ? 'off' : state;
      await control.getByRole('button', { name: fixtureState, exact: true }).click();
      await original.evaluate(
        ({ state, question, width }) => {
          globalThis.previewPopupState(
            state === 'manual-paused'
              ? 'manual-paused'
              : state.startsWith('manual-')
                ? 'manual'
                : state === 'paused'
                  ? 'paused'
                  : 'connected',
          );
          if (state.startsWith('manual-')) {
            globalThis.eval(
              'source=' + JSON.stringify(state === 'manual-paused' ? 'audio' : state.slice(7)),
            );
            globalThis.elapsedCapture = () => '00:00';
          }
          globalThis.eval(
            'audioOn=' +
              ['audio', 'both'].includes(state) +
              ';videoOn=' +
              ['video', 'both'].includes(state) +
              ';paused=' +
              (state === 'paused' || state === 'manual-paused') +
              ';answerMode=' +
              JSON.stringify(
                ['on-demand', 'detected', 'expanded'].includes(state) ? 'on-demand' : 'automatic',
              ) +
              ';detected=' +
              JSON.stringify(['detected', 'expanded'].includes(state) ? question : '') +
              ";profileChoice='general';batch04QuestionOpen=false",
          );
          globalThis.renderPopup();
          globalThis.document.querySelector('.popup-frame').style.width = width + 'px';
        },
        { state, question, width },
      );
      if (state === 'expanded') {
        await popup.locator('.b04-question-toggle').click();
        await original.evaluate(() => globalThis.batch04QuestionToggle());
      } else if (state === 'view' || state === 'menu') {
        await popup
          .getByRole('button', {
            name: state === 'view' ? 'Answer view' : 'More actions',
            exact: true,
          })
          .click();
        await original.evaluate(
          (state) => globalThis.batch04Toggle(state === 'view' ? 'View' : 'Menu'),
          state,
        );
      }
      await control.evaluate((element) => {
        element.hidden = true;
      });
      for (const page of [original, actual]) {
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        await page.evaluate(() => {
          globalThis.document.activeElement?.blur();
          globalThis.scrollTo(0, 0);
        });
      }
      const markup = await original
        .locator('.popup-frame')
        .evaluate((element) => element.outerHTML);
      const candidate = await actual.evaluate(() => {
        const live = globalThis.document.querySelector('.b04-popup');
        const clone = live.cloneNode(true);
        // outerHTML alone loses React-controlled select values. Serialize the
        // selected option from the live control into the detached copy.
        const liveSelects = [...live.querySelectorAll('select')];
        for (const [index, select] of [...clone.querySelectorAll('select')].entries()) {
          const source = liveSelects[index];
          for (const [optionIndex, option] of [...select.options].entries())
            option.toggleAttribute('selected', source.options[optionIndex].selected);
        }
        return {
          html: clone.outerHTML,
          css: Array.from(globalThis.document.styleSheets)
            .map((sheet) => {
              if (sheet.ownerNode?.nodeName !== 'STYLE')
                throw new Error('Expected inline fixture CSS');
              return sheet.ownerNode.textContent;
            })
            .join('\n'),
        };
      });
      const shell = (markup, css) =>
        `<!doctype html><html lang="en" data-theme="dark" data-popup-tab><head>
        <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>${css} body { margin:0!important; background:var(--bg)!important; width:${width}px!important; }</style>
        </head><body><div id="root">${markup}</div></body></html>`;
      await approved.setContent(shell(markup, styles));
      await captured.setContent(shell(candidate.html, candidate.css));
      const mode = ['on-demand', 'detected', 'expanded'].includes(state)
        ? 'on-demand'
        : 'automatic';
      for (const page of [approved, actual, captured])
        await expect(page.getByRole('combobox', { name: 'Answer mode' })).toHaveValue(mode);
      for (const page of [approved, captured])
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
      const differences = [];
      // Capture the full layout beneath open menus to diagnose inherited
      // backgrounds and absolute positions, not just menu-local bounds.
      const workspace = await Promise.all(
        [approved, captured, actual].map((page) =>
          page.evaluate(() =>
            [
              ...globalThis.document.querySelectorAll(
                '.popup-frame, .b04-popup, .batch04-header, .b04-header, .live-top, .live-toolbar, .mode-line, .b04-mode-line, .conversation-panel, .conversation-feed, .conversation-tabs, .conversation-switch, .batch04-popover, .b04-popover',
              ),
            ]
              .filter((element) => element.getClientRects().length)
              .map((element) => {
                const rect = element.getBoundingClientRect();
                const style = globalThis.getComputedStyle(element);
                return {
                  className: element.className,
                  bounds: [rect.x, rect.y, rect.width, rect.height],
                  backgroundColor: style.backgroundColor,
                  borderRadius: style.borderRadius,
                  boxShadow: style.boxShadow,
                  overflow: style.overflow,
                };
              }),
          ),
        ),
      );
      if (state === 'view' || state === 'menu') {
        // The complete menu clip includes a fractional trailing row of feed.
        // Verify the underlay allocation rather than discarding that row.
        const baselineFeed = approved.locator('.conversation-panel');
        const candidateFeed = captured.locator('.conversation-feed');
        const baselineBounds = await baselineFeed.boundingBox();
        const candidateBounds = await candidateFeed.boundingBox();
        assert.deepEqual(candidateBounds, baselineBounds, 'Menu underlay allocation must match');
        await expect(captured.locator('.b04-feed-empty strong')).toHaveText('No answers yet');
      }
      for (const [referenceSelector, candidateSelector] of regions) {
        const left = approved.locator(referenceSelector).first();
        const right = captured.locator(candidateSelector).first();
        const live = actual.locator(candidateSelector).first();
        const visible = await Promise.all(
          [left, right, live].map((locator) => locator.isVisible()),
        );
        if (visible.every((value) => !value)) continue;
        if (!visible.every(Boolean)) {
          differences.push({ region: referenceSelector, visibility: visible });
          continue;
        }
        const prefix = `v617-connected-${state}-${width}-${referenceSelector.replace(/[^a-zA-Z0-9]/g, '')}`;
        const images = await Promise.all(
          [left, right, live].map((locator, index) =>
            locator.screenshot({
              animations: 'disabled',
              caret: 'hide',
              ...(shots
                ? {
                    path: resolve(
                      shots,
                      prefix + ['-reference.png', '-actual.png', '-live.png'][index],
                    ),
                  }
                : {}),
            }),
          ),
        );
        const expected = await inspect(left, left);
        const actualProperties = await inspect(right, right);
        const liveProperties = await inspect(live, live);
        const pixelMatch = images[0].equals(images[1]);
        comparisons.push({ state, width, region: referenceSelector, pixelMatch });
        if (
          !pixelMatch ||
          JSON.stringify(expected) !== JSON.stringify(actualProperties) ||
          JSON.stringify(actualProperties) !== JSON.stringify(liveProperties)
        )
          differences.push({
            region: referenceSelector,
            pixelMatch,
            expected,
            actual: actualProperties,
            live: liveProperties,
            descendants: await Promise.all(
              [left, right, live].map((locator) =>
                locator.evaluate((root) => {
                  const origin = root.getBoundingClientRect();
                  return [...root.querySelectorAll('button, select, svg, strong, small, span, i')]
                    .filter((element) => element.getClientRects().length)
                    .map((element) => {
                      const r = element.getBoundingClientRect();
                      const c = globalThis.getComputedStyle(element);
                      return {
                        tag: element.tagName,
                        text: element.textContent.trim(),
                        path: element.querySelector('path')?.getAttribute('d'),
                        bounds: [r.x - origin.x, r.y - origin.y, r.width, r.height],
                        properties: Object.fromEntries(
                          [
                            'fontSize',
                            'fontWeight',
                            'lineHeight',
                            'color',
                            'backgroundColor',
                            'borderColor',
                            'borderRadius',
                            'padding',
                            'margin',
                            'gap',
                            'display',
                            'opacity',
                            'alignItems',
                            'justifyContent',
                          ].map((key) => [key, c[key]]),
                        ),
                      };
                    });
                }),
              ),
            ),
          });
      }
      results.push({ state, width, differences, workspace });
      if (differences.length)
        failures.push(state + '-' + width + ': ' + differences.length + ' differing regions');
      // Reading area is a real layout allocation, not simulated answer content.
      const feed = await popup.locator('.conversation-feed').boundingBox();
      const frame = await popup.boundingBox();
      assert(
        feed && frame && feed.height >= 110,
        'Connected popup must reserve at least 110px for answers',
      );
      await control.evaluate((element) => {
        element.hidden = false;
      });
    }
  }
  await actual.setViewportSize({ width: 320, height: 900 });
  await actual.reload();
  await popup.getByRole('button', { name: 'More actions' }).click();
  await expect(popup.locator('.sm-more-menu button')).toHaveText(['Share session', 'Session history', 'Keyboard shortcuts']);
  await expect(popup.getByRole('button', { name: 'Share session' })).toBeFocused();
  await actual.keyboard.press('End');
  await expect(popup.getByRole('button', { name: 'Keyboard shortcuts' })).toBeFocused();
  await actual.keyboard.press('Escape');
  await expect(popup.getByRole('button', { name: 'More actions' })).toBeFocused();
  await popup.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(popup.locator('.sm-settings-menu button')).toHaveText(['AI Configuration', 'AI Behavior', 'Appearance', 'Privacy & Permissions']);
  await expect(popup.locator('.sm-more-menu')).toBeHidden();
  await actual.keyboard.press('Escape');
  await expect(popup.getByRole('button', { name: 'Settings', exact: true })).toBeFocused();

  await popup.getByRole('button', { name: 'Answer view', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Popup', exact: true })).toBeFocused();
  await actual.keyboard.press('ArrowDown');
  await actual.keyboard.press('Enter');
  await expect(actual.locator('output')).toHaveText('In-Tab Overlay');
  await popup.getByRole('button', { name: 'Audio · Off' }).click();
  await expect(actual.locator('output')).toHaveText('Audio authorization');
  await popup.getByRole('button', { name: 'Video · Off' }).click();
  await expect(actual.locator('output')).toHaveText('Video authorization');
  await popup.getByRole('button', { name: 'Analyze screenshot' }).click();
  await expect(
    popup.getByText('Everyone has consented and this session permits AI assistance.'),
  ).toBeVisible();
  await expect(actual.locator('output')).toHaveText('Video authorization');
  await control.getByRole('button', { name: 'paused', exact: true }).click();
  await expect(popup.getByRole('button', { name: 'Audio · Paused' })).toBeDisabled();
  await expect(popup.getByRole('button', { name: 'Video · Paused' })).toBeDisabled();
  await popup.getByRole('button', { name: 'Resume session' }).click();
  await expect(actual.locator('output')).toHaveText('Resume authorization');
  await control.getByRole('button', { name: 'detected', exact: true }).click();
  await popup.locator('.b04-question-toggle').click();
  await expect(popup.locator('.b04-question-full')).toHaveText(question);
  await popup.getByRole('button', { name: 'Generate Answer' }).click();
  await expect(actual.locator('output')).toHaveText('Generate');
  // Confirm actual selection changes, not just the fixture state preset.
  await popup.getByRole('combobox', { name: 'Answer mode' }).selectOption('automatic');
  await expect(popup.locator('.b04-detected')).toHaveCount(0);
  await popup.getByRole('combobox', { name: 'Answer mode' }).selectOption('on-demand');
  await expect(popup.locator('.b04-detected')).toBeVisible();
  log('V6.17 Batch 04 chrome comparisons:', results.length);
  log('V6.17 Batch 04 discrepancies:', failures);
  assert.deepEqual(pageErrors, []);
  assert.equal(results.length, 45, 'All responsive states must complete');
  assert.equal(comparisons.length, 201, 'All required region pairs must be captured');
  assert.equal(failures.length, 0, failures.join('\n'));
} finally {
  if (shots)
    await writeFile(
      resolve(shots, 'v617-connected-measurements.json'),
      JSON.stringify({ results, comparisons, failures, pageErrors }, null, 2),
    );
  await browser?.close();
  vite.kill();
}
