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
);
const styles = reference.match(/<style>([\s\S]*?)<\/style>/)?.[1];
assert(styles);
const port = 4181;
const url = `http://127.0.0.1:${port}/tests/fixtures/composer-feed.html`;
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
const drafts = {
  empty: '',
  typed: 'Explain the trade-offs of a distributed cache.',
  multiline: 'Compare cache strategies.\nInclude invalidation and consistency.',
  paused: '',
  transcript: '',
};
const regions = [
  ['.b05-composer', '.ask-composer'],
  ['.b05-feed', '.conversation-feed'],
  ['.b05-composer textarea', '.ask-composer textarea'],
];
const comparisons = [];
const pageErrors = [];
const interactions = [];
let browser;
try {
  await expect
    .poll(
      () =>
        globalThis
          .fetch(url)
          .then((response) => response.ok)
          .catch(() => false),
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
  const actual = await context.newPage();
  const approved = await context.newPage();
  const captured = await context.newPage();
  for (const page of [original, actual, approved, captured])
    page.on('pageerror', (error) => pageErrors.push(error.message));
  await original.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await original.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await original.setContent(reference);
  for (const width of [420, 390, 320]) {
    const viewport = { width: width === 420 ? 1440 : width + 24, height: 1000 };
    for (const page of [original, actual, approved, captured])
      await page.setViewportSize(viewport);
    for (const [state, draft] of Object.entries(drafts)) {
      await actual.goto(url);
      await actual.evaluate((width) => {
        globalThis.document.body.style.width = width + 'px';
      }, width);
      const popup = actual.locator('.b04-popup');
      const controls = actual.getByRole('region', { name: 'Fixture controls' });
      await controls.getByRole('button', { name: state, exact: true }).click();
      if (state === 'transcript')
        await popup.getByRole('button', { name: 'Transcript', exact: true }).click();
      await original.evaluate(
        ({ state, draft, width }) => {
          globalThis.previewPopupState(state === 'paused' ? 'paused' : 'connected');
          globalThis.eval(
            'audioOn=false;videoOn=false;demoAnswers=[];transcript=[];attachments=[];askConsent=false;askText=' +
              JSON.stringify(draft) +
              ';feedTab=' +
              JSON.stringify(state === 'transcript' ? 'transcript' : 'answers'),
          );
          globalThis.renderPopup();
          globalThis.document.querySelector('.popup-frame').style.width = width + 'px';
        },
        { state, draft, width },
      );
      await controls.evaluate((element) => {
        element.hidden = true;
      });
      for (const page of [original, actual]) {
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        await page.evaluate(() => {
          globalThis.document.activeElement?.blur();
          globalThis.scrollTo(0, 0);
        });
      }
      await expect(popup.locator('textarea')).toHaveValue(draft);
      const markup = await original.locator('.popup-frame').evaluate((element) => element.outerHTML);
      const candidate = await actual.evaluate(() => {
        const live = globalThis.document.querySelector('.b04-popup');
        const clone = live.cloneNode(true);
        for (const [index, textarea] of [...clone.querySelectorAll('textarea')].entries())
          textarea.textContent = live.querySelectorAll('textarea')[index].value;
        for (const [index, input] of [...clone.querySelectorAll('input[type="checkbox"]')].entries())
          input.toggleAttribute('checked', live.querySelectorAll('input[type="checkbox"]')[index].checked);
        return {
          html: clone.outerHTML,
          css: Array.from(globalThis.document.styleSheets)
            .map((sheet) => sheet.ownerNode.textContent)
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
      for (const [referenceSelector, candidateSelector] of regions) {
        const left = approved.locator(referenceSelector).first();
        const right = captured.locator(candidateSelector).first();
        const live = actual.locator(candidateSelector).first();
        const prefix = `v617-composer-${state}-${width}-${referenceSelector.replace(/[^a-zA-Z0-9]/g, '')}`;
        const images = await Promise.all(
          [left, right, live].map((locator, index) =>
            locator.screenshot({
              animations: 'disabled',
              caret: 'hide',
              ...(shots
                ? { path: resolve(shots, prefix + ['-reference.png', '-actual.png', '-live.png'][index]) }
                : {}),
            }),
          ),
        );
        const measurements = await Promise.all(
          [left, right, live].map((locator) =>
            locator.evaluate((element) => {
              const rect = element.getBoundingClientRect();
              const style = globalThis.getComputedStyle(element);
              return {
                bounds: [rect.width, rect.height],
                fontSize: style.fontSize,
                lineHeight: style.lineHeight,
                color: style.color,
                backgroundColor: style.backgroundColor,
                borderRadius: style.borderRadius,
                padding: style.padding,
                gap: style.gap,
              };
            }),
          ),
        );
        comparisons.push({
          state,
          width,
          region: referenceSelector,
          pixelMatch: images[0].equals(images[1]),
          measurements,
        });
      }
    }
  }
  await actual.goto(url);
  const composer = actual.locator('.ask-composer');
  await composer.locator('textarea').fill('Check consent before sending.');
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await composer.getByRole('checkbox').check();
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  interactions.push('Send requires explicit consent');
  await actual.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(actual.getByRole('region', { name: 'Transcript entries' })).toBeVisible();
  await actual.getByRole('button', { name: 'Answers', exact: true }).click();
  await expect(actual.getByRole('region', { name: 'Live answers' })).toBeVisible();
  interactions.push('Answers and Transcript switch');
  assert.deepEqual(pageErrors, []);
  assert.equal(comparisons.length, 45);
  const failures = comparisons.filter(
    ({ pixelMatch, measurements }) =>
      !pixelMatch || JSON.stringify(measurements[0]) !== JSON.stringify(measurements[1]),
  );
  log('V6.17 Batch 05 initial region comparisons:', comparisons.length);
  log('V6.17 Batch 05 initial discrepancies:', failures.length);
  assert.equal(failures.length, 0, 'Batch 05 exact baseline subset is not yet matched');
} finally {
  if (shots)
    await writeFile(
      resolve(shots, 'v617-composer-measurements.json'),
      JSON.stringify({ comparisons, pageErrors, interactions }, null, 2),
    );
  await browser?.close();
  vite.kill();
}
