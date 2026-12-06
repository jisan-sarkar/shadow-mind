import assert from 'node:assert/strict';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { chromium } from '@playwright/test';

// The complete style element from the approved HTML is stored byte-for-byte in a
// test-only .txt fixture. The actual popup and Settings CSS comes from WXT's
// generated HTML entrypoints, not from a reconstructed source import order.
const read = (path) => readFile(resolve(path), 'utf8');
const output = resolve('apps/extension/.output/chrome-mv3');
async function bundledStyles(entrypoint) {
  const html = await readFile(resolve(output, entrypoint + '.html'), 'utf8');
  const links = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map(([tag]) => tag)
    .filter((tag) => /\brel=["']stylesheet["']/.test(tag))
    .map((tag) => tag.match(/\bhref=["']([^"']+)["']/)?.[1]);
  assert(links.length && links.every(Boolean), 'Missing bundled CSS: ' + entrypoint);
  return (
    await Promise.all(
      links.map((href) => readFile(resolve(output, href.replace(/^\//, '')), 'utf8')),
    )
  ).join('\n');
}

const [approvedHtml, reference, popup, settings, overlaySource] = await Promise.all([
  read('tests/native/fixtures/v617-approved-html.txt'),
  read('tests/native/fixtures/v617-approved-style.txt'),
  bundledStyles('popup'),
  bundledStyles('options'),
  read('apps/extension/capture/meeting-overlay.ts'),
]);
assert.equal(
  createHash('sha256').update(approvedHtml).digest('hex'),
  '5a132da1fc6c8c5d9945f0da9bf15c7a14ac8b7fd65d7b8a9a0fa81b2d79f72d',
  'The approved V6.17 HTML changed',
);
assert.equal(
  approvedHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1],
  reference,
  'The foundation stylesheet must be the exact embedded approved HTML style',
);
const overlay = overlaySource.match(/style\.textContent = `([\s\S]*?)`;/)?.[1];
assert(overlay, 'Missing production overlay shadow stylesheet');
assert.equal(
  createHash('sha256').update(reference).digest('hex'),
  '8a16f84721dfc917f9676868f7aa143eb22e966d79e496136078e14c91534c1b',
  'The approved V6.17 stylesheet changed',
);

const layout = `
  body { width: 100% !important; margin: 0; background: #141821; }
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
  'outlineColor',
  'outlineStyle',
  'outlineWidth',
  'outlineOffset',
  'accentColor',
  'textDecorationLine',
  'transitionDuration',
  'transitionProperty',
  'boxShadow',
  'borderLeftWidth',
  'borderRightWidth',
  'borderBottomWidth',
];
const interactive = ['normal', 'primary', 'danger', 'quiet', 'icon'];
const focusableFields = ['text', 'select', 'textarea', 'checkbox', 'radio', 'link'];
const designTokens = [
  '--bg',
  '--panel',
  '--soft',
  '--ink',
  '--muted',
  '--border',
  '--control-border',
  '--accent',
  '--accent-hover',
  '--accent-active',
  '--on-accent',
  '--focus',
  '--success',
  '--warning',
  '--danger',
  '--space-1',
  '--space-2',
  '--space-3',
  '--space-4',
  '--space-6',
  '--space-8',
  '--radius',
  '--control-radius',
  '--panel-radius',
  '--dialog-radius',
  '--font-body',
  '--font-label',
  '--font-support',
  '--font-component',
  '--font-section',
  '--font-page',
  '--control-height',
  '--compact-height',
  '--primary-height',
];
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
const defaultSheets = [];
const contracts = [];
const mismatches = [];
async function compareContract(pages, name, selector, keys) {
  const values = await Promise.all(
    pages.map((page) =>
      page.locator(selector).evaluate((element, properties) => {
        const style = element.ownerDocument.defaultView.getComputedStyle(element);
        return Object.fromEntries(
          properties.map((key) => [
            key,
            key.startsWith('--') ? style.getPropertyValue(key).trim() : style[key],
          ]),
        );
      }, keys),
    ),
  );
  const differences = Object.fromEntries(
    keys
      .filter((key) => values[0][key] !== values[1][key])
      .map((key) => [key, [values[0][key], values[1][key]]]),
  );
  contracts.push({ name, differences });
  if (Object.keys(differences).length) mismatches.push(name + ': ' + JSON.stringify(differences));
}
async function renderFixture(page, surface, isReference) {
  const css = isReference ? reference : { popup, settings, overlay }[surface];
  const className = isReference
    ? { popup: 'popup-frame', settings: 'settings-document', overlay: 'overlay-window' }[surface]
    : { popup: 'popup', settings: 'options-content', overlay: '' }[surface];
  const content = `<section id="fixture" class="${className}">${markup(isReference ? 'icon-button' : 'icon')}</section>`;
  if (!isReference && surface === 'overlay') {
    // Test-only open shadow root. Production uses a closed shadow root.
    await page.setContent(
      '<!doctype html><html data-theme="dark"><body style="margin:0;background:#141821"><div id="overlay-host"></div></body></html>',
    );
    await page.evaluate(
      ({ css, layout, content }) => {
        const host = globalThis.document.querySelector('#overlay-host');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<style>' + css + '\n' + layout + '</style>' + content;
      },
      { css, layout, content },
    );
  } else {
    await page.setContent(
      `<!doctype html><html data-theme="dark"><head><style>${css}\n${layout}</style></head>
       <body>${content}</body></html>`,
    );
  }
  await page.evaluate(() => globalThis.document.fonts.ready.then(() => true));
}
try {
  for (const surface of ['popup', 'settings', 'overlay']) {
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
      await renderFixture(page, surface, isReference);
    }
    for (const width of [420, 320]) {
      const prefix = `v617-foundation-${surface}-${width}`;
      const images = [];
      for (const [i, page] of pages.entries()) {
        await page.setViewportSize({ width, height: 700 });
        await page.mouse.move(0, 690);
        await page.evaluate(() => {
          const root =
            globalThis.document.querySelector('#overlay-host')?.shadowRoot ?? globalThis.document;
          root.activeElement?.blur();
        });
        images.push(
          await page.locator('#fixture').screenshot({
            animations: 'disabled',
            ...(shots
              ? { path: resolve(shots, prefix + (i === 0 ? '-reference.png' : '-actual.png')) }
              : {}),
          }),
        );
      }
      await compareContract(pages, prefix + ' design tokens', '#fixture', designTokens);
      await compareContract(pages, prefix + ' outline icon', '#icon svg', [
        'width',
        'height',
        'stroke',
        'strokeWidth',
        'strokeLinecap',
        'strokeLinejoin',
        'flexShrink',
      ]);
      const pixelMatch = images[0].equals(images[1]);
      defaultSheets.push({ surface, width, pixelMatch });
      if (!pixelMatch) mismatches.push(prefix + ': default screenshot differs');
      for (const id of controls) {
        const states = interactive.includes(id)
          ? ['default', 'hover', 'active', 'focus']
          : focusableFields.includes(id)
            ? ['default', 'focus']
            : ['default'];
        for (const state of states) {
          const values = [];
          const interactionImages = [];
          for (const [i, page] of pages.entries()) {
            // Start each interaction with fresh markup and a pointer outside the fixture.
            // Never compare a reused hover/pressed paint against a fresh document.
            await page.bringToFront();
            await page.mouse.move(0, 690);
            await renderFixture(page, surface, i === 0);
            const control = page.locator('#' + id);
            await page.evaluate(() => {
              const root =
                globalThis.document.querySelector('#overlay-host')?.shadowRoot ??
                globalThis.document;
              root.activeElement?.blur();
            });
            if (state === 'hover') await control.hover();
            else if (state === 'active') {
              await control.hover();
              await page.mouse.down();
            } else if (state === 'focus') {
              // Reach the target using real sequential keyboard navigation.
              for (let step = 0; step < controls.length + 1; step++) {
                await page.keyboard.press('Tab');
                if (await control.evaluate((element) => element.matches(':focus-visible'))) break;
              }
              assert(
                await control.evaluate((element) => element.matches(':focus-visible')),
                prefix + ' ' + id + ': keyboard focus was not visible',
              );
            }
            // Let Chromium finish the focus paint before capturing the sheet.
            await page.evaluate(
              () =>
                new Promise((resolve) =>
                  globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(resolve)),
                ),
            );
            values.push(
              await control.evaluate((element, keys) => {
                const style = element.ownerDocument.defaultView.getComputedStyle(element);
                return Object.fromEntries(keys.map((key) => [key, style[key]]));
              }, properties),
            );
            if (state !== 'default')
              interactionImages.push(
                await page.locator('#fixture').screenshot({ animations: 'disabled' }),
              );
            if (state === 'active') await page.mouse.up();
          }
          const differences = Object.fromEntries(
            properties
              .filter((key) => values[0][key] !== values[1][key])
              .map((key) => [key, [values[0][key], values[1][key]]]),
          );
          const interactionPixelMatch =
            state === 'default' ? null : interactionImages[0].equals(interactionImages[1]);
          records.push({
            surface,
            width,
            id,
            state,
            pixelMatch: interactionPixelMatch,
            differences,
          });
          if (interactionPixelMatch === false) {
            const name = prefix + '-' + id + '-' + state;
            mismatches.push(name + ': interaction screenshot differs');
            if (shots)
              await Promise.all([
                writeFile(resolve(shots, name + '-reference.png'), interactionImages[0]),
                writeFile(resolve(shots, name + '-actual.png'), interactionImages[1]),
              ]);
          }
          if (Object.keys(differences).length)
            mismatches.push(`${prefix} ${id} ${state}: ${JSON.stringify(differences)}`);
        }
      }
    }
    for (const page of pages) {
      await page.mouse.move(0, 690);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    for (const id of interactive) {
      await compareContract(pages, surface + ' ' + id + ' motion', '#' + id, [
        'transitionDuration',
        'transitionProperty',
        'transitionTimingFunction',
      ]);
    }
    if (surface === 'settings') {
      // Match common compound-control properties, not the future Settings page layout.
      for (const [i, page] of pages.entries()) {
        const ref = i === 0;
        const css = ref ? reference : settings;
        const nav = ref
          ? '<div class="settings-sidebar"><button id="nav-normal" class="nav-link">Capture</button><button id="nav-selected" class="nav-link active">Preferences</button></div>'
          : '<nav class="options-nav"><a href="#capture" id="nav-normal">Capture</a><a href="#preferences" id="nav-selected" aria-current="page">Preferences</a></nav>';
        const joined = ref
          ? '<div class="field"><div class="key-field"><input id="key-input" type="password" placeholder="Enter API key"><button id="key-toggle" class="b07-key-toggle">Show</button></div></div>'
          : '<div class="field"><div class="key-field ai-key-field"><input id="key-input" type="password" placeholder="Enter API key"><button id="key-toggle" class="ai-admin-key-toggle">Show</button></div></div>';
        // V6.17 renders these cards inside .b07-ai; the later context overrides historical defaults.
        const card = ref
          ? '<div class="b07-ai"><button id="provider-normal" class="provider-card b07-edit">Provider</button><button id="provider-selected" class="provider-card b07-edit active">Provider</button></div>'
          : '<button id="provider-normal" class="ai-provider-card" aria-pressed="false">Provider</button><button id="provider-selected" class="ai-provider-card" aria-pressed="true">Provider</button>';
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setContent(
          `<!doctype html><html data-theme="dark"><head><style>${css}\n${layout}</style></head>
          <body><div id="fixture" class="${ref ? 'settings-document' : 'options-content'}">${nav}${joined}${card}</div></body></html>`,
        );
      }
      const common = [
        'fontSize',
        'fontWeight',
        'lineHeight',
        'padding',
        'minHeight',
        'borderRadius',
        'borderTopColor',
        'borderTopWidth',
        'backgroundColor',
        'color',
        'boxShadow',
      ];
      for (const width of [420, 320]) {
        for (const page of pages) await page.setViewportSize({ width, height: 700 });
        for (const id of [
          'nav-normal',
          'nav-selected',
          'key-input',
          'key-toggle',
          'provider-normal',
          'provider-selected',
        ]) {
          await compareContract(pages, 'settings ' + width + ' ' + id, '#' + id, [
            ...common,
            ...(id.startsWith('key-') ? ['borderLeftWidth', 'minWidth', 'height'] : ['gap']),
          ]);
        }
      }
    }
    for (const page of pages) await page.close();
  }
  log('V6.17 foundation control-state comparisons:', records.length);
  log('V6.17 foundation additional contract groups:', contracts.length);
  if (shots)
    await writeFile(
      resolve(shots, 'v617-foundation-measurements.json'),
      JSON.stringify({ defaultSheets, records, contracts }, null, 2),
    );
  assert.equal(mismatches.length, 0, mismatches.join('\n'));
  log('V6.17 foundation: shared control cascade and default/interaction screenshots match.');
} finally {
  await browser.close();
}
