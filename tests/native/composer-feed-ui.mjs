import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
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
    for (const page of [original, actual, approved, captured]) await page.setViewportSize(viewport);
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
      const markup = await original
        .locator('.popup-frame')
        .evaluate((element) => element.outerHTML);
      const candidate = await actual.evaluate(() => {
        const live = globalThis.document.querySelector('.b04-popup');
        const clone = live.cloneNode(true);
        for (const [index, textarea] of [...clone.querySelectorAll('textarea')].entries())
          textarea.textContent = live.querySelectorAll('textarea')[index].value;
        for (const [index, input] of [
          ...clone.querySelectorAll('input[type="checkbox"]'),
        ].entries())
          input.toggleAttribute(
            'checked',
            live.querySelectorAll('input[type="checkbox"]')[index].checked,
          );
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
  await composer.getByRole('checkbox').uncheck();
  await composer.locator('textarea').press('Enter');
  await expect(composer.locator('textarea')).toHaveValue('Check consent before sending.');
  await expect(composer.getByRole('button', { name: 'Record question' })).toBeDisabled();
  await expect(
    composer.getByText('Isolated fixture: provider requests are unavailable.'),
  ).toHaveCount(0);
  interactions.push('Keyboard submission and microphone are blocked without consent');

  const picker = composer.locator('input[type="file"]');
  const document = (name, value) => ({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(value),
  });
  await picker.setInputFiles(document('notes.txt', 'Synthetic attachment preview.'));
  const files = composer.getByRole('list', { name: 'Attached files' });
  await expect(files).toContainText('notes.txt');
  await files.getByRole('button', { name: 'notes.txt · 1 KiB' }).click();
  const preview = composer.getByRole('region', { name: 'notes.txt' });
  await expect(preview).toContainText('Synthetic attachment preview.');
  await preview.getByRole('button', { name: 'Close preview' }).click();
  await expect(preview).toHaveCount(0);
  await files.getByRole('button', { name: 'notes.txt · 1 KiB' }).click();
  await preview.getByRole('button', { name: 'Close preview' }).focus();
  await actual.keyboard.press('Escape');
  await expect(preview).toHaveCount(0);
  await picker.setInputFiles(document('second.txt', 'Second document.'));
  await picker.setInputFiles(document('third.txt', 'Third document.'));
  await expect(composer.getByRole('status')).toContainText(
    'Attach up to three images and two documents.',
  );
  await expect(files).not.toContainText('third.txt');
  await picker.setInputFiles(document('unsupported.exe', 'Unsupported format.'));
  await expect(composer.getByRole('status')).toContainText('Choose a PDF, DOCX');
  await picker.setInputFiles(document('empty.txt', ''));
  await expect(composer.getByRole('status')).toContainText('Choose a document under 96 KiB.');
  await files.getByRole('button', { name: 'Remove notes.txt' }).click();
  await expect(files).not.toContainText('notes.txt');
  await files.getByRole('button', { name: 'Clear files' }).click();
  await expect(files).toHaveCount(0);
  interactions.push('Document preview, Escape, limits, invalid files, removal and clear');

  await composer.getByRole('checkbox').check();
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(composer.getByRole('status')).toHaveText(
    'Isolated fixture: provider requests are unavailable.',
  );
  await expect(composer.locator('textarea')).toHaveValue('Check consent before sending.');
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  interactions.push('Rejected request retains the draft and permits retry');

  await actual.getByRole('button', { name: 'paused', exact: true }).click();
  await expect(composer.locator('textarea')).toBeDisabled();
  await composer.getByRole('checkbox').check();
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await expect(composer.getByRole('button', { name: 'Record question' })).toBeDisabled();
  await expect(composer.getByRole('button', { name: 'Attach file' })).toBeDisabled();
  await expect(composer.getByRole('button', { name: 'More input tools' })).toBeDisabled();
  await expect(
    composer.getByText('Isolated fixture: provider requests are unavailable.'),
  ).toHaveCount(0);
  interactions.push('Paused session prevents submission, attachment and recording');
  await actual.getByRole('button', { name: 'empty', exact: true }).click();
  const menu = composer.getByRole('button', { name: 'More input tools' });
  await menu.click();
  await expect(composer.getByRole('button', { name: 'Review permissions' })).toBeFocused();
  await actual.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await composer.getByRole('button', { name: 'Review permissions' }).click();
  await expect(composer.getByRole('checkbox')).toBeFocused();
  interactions.push('Input menu keyboard dismissal and permission review');

  await actual.getByRole('button', { name: 'completed', exact: true }).click();
  const feed = actual.locator('.b05-feed');
  await expect(feed.getByText('1 answer', { exact: true })).toBeVisible();
  await expect(feed.getByRole('button', { name: 'Copy code block' })).toBeVisible();
  await expect(feed.getByRole('region', { name: 'Answer table' })).toBeVisible();
  const actions = feed.getByRole('button', { name: 'More answer actions' });
  await actions.click();
  await expect(feed.getByRole('button', { name: 'Shorten' })).toBeFocused();
  await actual.keyboard.press('Escape');
  await expect(actions).toBeFocused();
  interactions.push('Completed answer, code, table and refinement menu');

  await actual.getByRole('button', { name: 'streaming', exact: true }).click();
  await expect(feed.getByRole('button', { name: 'Stop answer' })).toBeVisible();
  await expect(composer.getByRole('button', { name: 'Stop Generation' })).toBeVisible();
  await expect(composer.locator('textarea')).toBeDisabled();
  await actual.getByRole('button', { name: 'interrupted', exact: true }).click();
  await expect(feed.getByText('Generation stopped · Partial answer preserved.')).toBeVisible();
  await actual.getByRole('button', { name: 'failed', exact: true }).click();
  await expect(feed.getByText('Generation failed. Your question is preserved.')).toBeVisible();
  await feed.getByRole('button', { name: 'Retry answer' }).click();
  await expect(composer.locator('textarea')).toHaveValue(
    'What are the trade-offs of a distributed cache?',
  );
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  interactions.push('Streaming, interrupted, failed and consent-gated reviewed retry');

  await actual.getByRole('button', { name: 'mixed-transcript', exact: true }).click();
  await feed.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(feed.getByText('Meeting captions', { exact: false })).toBeVisible();
  await expect(feed.getByText('Tab audio', { exact: false })).toBeVisible();
  await expect(feed.getByText('Voice question', { exact: false })).toBeVisible();
  await expect(feed.getByRole('button', { name: 'Copy transcript' })).toBeVisible();
  interactions.push('Populated transcript preserves source attribution and copy');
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
