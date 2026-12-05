import assert from 'node:assert/strict';
import { log } from 'node:console';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium } from '@playwright/test';

// Test actual CSS imports (not a second candidate implementation) against the frozen
// V6.17 generic-control excerpt. Neutral fixture layout is identical on both sides.
const read = (path) => readFile(resolve(path), 'utf8');
const stripImports = (css) => css.replace(/^@import\s+[^;]+;\s*/gm, '');
const [reference, tokens, foundation, popup, settings, ask, ai, readiness, session] =
  await Promise.all([
    read('tests/native/fixtures/v617-foundation-reference.css'),
    read('packages/shared/ui-tokens.css'),
    read('apps/extension/assets/foundation.css'),
    read('apps/extension/assets/styles.css'),
    read('apps/extension/entrypoints/options/styles.css'),
    read('packages/ui/src/ask.css'),
    read('packages/ui/src/ai-configuration.css'),
    read('apps/extension/assets/before-connection.css'),
    read('apps/extension/assets/session-ready.css'),
  ]);

const layout = `
  body { width: 100% !important; }
  #fixture {
    position: static !important; box-shadow: none !important;
    overflow: visible !important; height: auto !important; min-height: 0 !important;
    max-height: none !important; max-width: none !important; width: 100% !important;
    margin: 0 !important; padding: 16px !important; border: 0 !important;
    border-radius: 0 !important; display: grid !important;
    grid-template-columns: minmax(0, 1fr) !important;
    gap: 12px !important; background: var(--bg) !important;
  }
  #fixture .test-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  #fixture .test-row > * { flex: none; }
  #fixture .test-field { display: grid; gap: 8px; }
  #fixture button, #fixture input, #fixture select, #fixture textarea { margin: 0; }
  #fixture .test-field label { display: block; }
  #fixture .test-row a { margin: 0; }
`;
const markup = (icon) => `
  <div class="test-row">
    <button id="normal">Default</button><button id="primary" class="primary">Primary</button>
    <button id="danger" class="danger">Danger</button><button id="quiet" class="quiet">Quiet</button>
    <button id="icon" class="${icon}" aria-label="Next">
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"
           fill="none" stroke="currentColor" stroke-width="1.75">
        <path d="M5 12h14m-7-7 7 7-7 7"/>
      </svg>
    </button>
  </div>
  <div class="test-row">
    <button id="disabled" disabled>Disabled</button>
    <button id="disabled-primary" class="primary" disabled>Disabled primary</button>
  </div>
  <div class="test-field field">
    <label id="field-label" for="text">Text field</label>
    <input id="text" placeholder="Placeholder">
    <select id="select"><option>Option</option></select>
    <textarea id="textarea" placeholder="Placeholder"></textarea>
  </div>
  <div class="test-row">
    <label><input type="checkbox" id="checkbox" checked> Checkbox</label>
    <label><input type="radio" id="radio" checked> Radio</label>
    <a id="link" href="#fixture">Learn more</a>
  </div>`;

const properties = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'color',
  'backgroundColor',
  'borderTopColor',
  'borderTopWidth',
  'borderRadius',
  'padding',
  'width',
  'height',
  'minHeight',
  'opacity',
  'cursor',
  'outlineStyle',
  'outlineWidth',
  'outlineOffset',
  'accentColor',
  'textDecorationLine',
  'transitionDuration',
  'transitionProperty',
];
const interactive = ['normal', 'primary', 'danger', 'quiet', 'icon'];
const controls = [
  ...interactive,
  'disabled',
  'disabled-primary',
  'text',
  'select',
  'textarea',
  'checkbox',
  'radio',
  'link',
  'field-label',
];
const shots = process.env.SHADOW_MIND_UI_SHOTS;
if (shots) await mkdir(shots, { recursive: true });

const browser = await chromium.launch();
const records = [];
const mismatches = [];
try {
  for (const surface of ['popup', 'settings']) {
    const pages = [];
    for (const isReference of [true, false]) {
      const page = await browser.newPage({
        viewport: { width: 420, height: 700 },
        deviceScaleFactor: 1,
        locale: 'en-US',
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      });
      pages.push(page);
      const css = isReference
        ? reference
        : surface === 'popup'
          ? [ask, session, readiness, tokens, foundation, stripImports(popup)].join('\n')
          : [tokens, foundation, stripImports(settings), ai].join('\n');
      const className = isReference
        ? surface === 'popup'
          ? 'popup-frame'
          : 'settings-document'
        : surface === 'popup'
          ? 'popup'
          : 'options-content';
      await page.setContent(
        `<!doctype html><html data-theme="dark"><head><style>${css}\n${layout}</style></head>
         <body><div id="fixture" class="${className}">${markup(isReference ? 'icon-button' : 'icon')}</div></body></html>`,
      );
      await page.evaluate(() => globalThis.document.fonts.ready.then(() => true));
    }
    for (const width of [420, 320]) {
      const prefix = `v617-foundation-${surface}-${width}`;
      const images = [];
      for (const [i, page] of pages.entries()) {
        await page.setViewportSize({ width, height: 700 });
        await page.mouse.move(0, 690);
        await page.evaluate(() => globalThis.document.activeElement?.blur());
        images.push(
          await page.locator('#fixture').screenshot({
            animations: 'disabled',
            ...(shots
              ? { path: resolve(shots, prefix + (i === 0 ? '-reference.png' : '-actual.png')) }
              : {}),
          }),
        );
      }
      const pixelMatch = images[0].equals(images[1]);
      if (!pixelMatch) mismatches.push(prefix + ': default screenshot differs');
      for (const id of controls) {
        const states = interactive.includes(id) ? ['default', 'hover', 'active', 'focus'] : ['default'];
        for (const state of states) {
          const values = [];
          for (const page of pages) {
            const control = page.locator('#' + id);
            await page.mouse.move(0, 690);
            await page.evaluate(() => globalThis.document.activeElement?.blur());
            if (state === 'hover') await control.hover();
            else if (state === 'active') {
              await control.hover();
              await page.mouse.down();
            } else if (state === 'focus') {
              await page.keyboard.press('Tab');
              await control.focus();
            }
            values.push(
              await control.evaluate((element, keys) => {
                const style = element.ownerDocument.defaultView.getComputedStyle(element);
                return Object.fromEntries(keys.map((key) => [key, style[key]]));
              }, properties),
            );
            if (state === 'active') await page.mouse.up();
          }
          const differences = Object.fromEntries(
            properties
              .filter((key) => values[0][key] !== values[1][key])
              .map((key) => [key, [values[0][key], values[1][key]]]),
          );
          records.push({ surface, width, id, state, pixelMatch, differences });
          if (Object.keys(differences).length)
            mismatches.push(`${prefix} ${id} ${state}: ${JSON.stringify(differences)}`);
        }
      }
    }
    for (const page of pages) await page.close();
  }
  log('V6.17 foundation control-state comparisons:', records.length);
  if (shots)
    await writeFile(resolve(shots, 'v617-foundation-measurements.json'), JSON.stringify(records, null, 2));
  assert.equal(mismatches.length, 0, mismatches.join('\n'));
  log('V6.17 foundation: shared control cascade and default control-sheet screenshots match.');
} finally {
  await browser.close();
}
