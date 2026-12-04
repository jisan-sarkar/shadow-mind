import console from 'node:console';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';
import { say, workspacePackage } from './processes.mjs';

const [service, ...args] = process.argv.slice(2);
let close = async () => {};
let stopping = false;
let start;

function ready(data = {}) {
  if (process.connected) process.send({ type: 'ready', ...data });
}

async function stop() {
  if (stopping) return;
  stopping = true;
  try {
    await start?.catch(() => {});
    await close();
  } catch {
    say('shutdown', 'Could not finish cleaning up the development worker.', process.stderr);
    process.exitCode = 1;
  } finally {
    if (process.connected) process.disconnect();
  }
}

process.once('disconnect', () => void stop());
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());

async function workspaceImport(app, name) {
  const require = createRequire(workspacePackage(app, 'package.json'));
  const entry = pathToFileURL(require.resolve(name)).href;
  const mod = await import(entry);
  return mod.default ?? mod;
}

start = (async () => {
  if (service === 'shared') {
    const ts = await workspaceImport('shared', 'typescript');
    const config = ts.createWatchCompilerHost(
      workspacePackage('shared', 'tsconfig.json'),
      { preserveWatchOutput: true },
      ts.sys,
      ts.createEmitAndSemanticDiagnosticsBuilderProgram,
      (diagnostic) =>
        ts.sys.write(
          ts.formatDiagnostic(diagnostic, {
            getCanonicalFileName: (file) => file,
            getCurrentDirectory: () => workspacePackage('shared'),
            getNewLine: () => '\n',
          }),
        ),
      (status) => say('types', ts.flattenDiagnosticMessageText(status.messageText, '\n')),
    );
    const shared = ts.createWatchProgram(config);
    close = async () => shared.close();
    ready();
  } else if (service === 'web' || service === 'fixture-web') {
    const vite = await workspaceImport('web', 'vite');
    const web = await vite.createServer({
      root: workspacePackage('web'),
      mode: service === 'web' ? 'development' : 'test',
      server: { port: Number(args[0]), strictPort: true },
    });
    close = () => web.close();
    await web.listen();
    web.printUrls();
    ready();
  } else if (service === 'extension') {
    const { createServer } = await workspaceImport('extension', 'wxt');
    let path;
    const dev = await createServer({
      root: workspacePackage('extension'),
      browser: 'chrome',
      logger: {
        level: 3,
        debug() {},
        log: console.log,
        info: console.log,
        warn: console.warn,
        error: console.error,
        fatal: console.error,
        success: console.log,
      },
      webExt: { disabled: true },
      dev: { server: { host: '127.0.0.1', origin: '127.0.0.1', port: 5174, strictPort: true } },
      hooks: {
        'config:resolved': (wxt) => {
          path = wxt.config.outDir;
        },
      },
    });
    close = () => dev.stop();
    await dev.start();
    const manifest = dev.currentOutput?.manifest;
    if (!path || !manifest?.background?.service_worker)
      throw new Error('WXT did not build the extension.');
    ready({ path, background: manifest.background.service_worker });
  } else if (service === 'browser') {
    const { chromium } = await import('@playwright/test');
    const [extension, background, headless] = args;
    const profile = await mkdtemp(join(tmpdir(), 'shadow-mind-dev-'));
    const removeProfile = () =>
      rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    close = removeProfile;
    const browser = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: headless === 'true',
      ignoreDefaultArgs: ['--mute-audio'],
      args: [`--load-extension=${extension}`, `--disable-extensions-except=${extension}`],
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    close = async () => {
      try {
        await browser.close();
      } finally {
        await removeProfile();
      }
    };
    browser.once('close', () => void stop());
    const page = browser.pages()[0] ?? (await browser.newPage());
    process.on('message', (message) => {
      if (message.type !== 'navigate') return;
      void page.goto(message.url).then((response) => {
        if (!response?.ok()) return navigationFailed();
        if (process.connected) process.send({ type: 'opened' });
      }, navigationFailed);
    });
    function navigationFailed() {
      say('navigation', 'Could not open the companion page.', process.stderr);
      process.exitCode = 1;
      void stop();
    }
    const isExtension = (worker) =>
      worker.url().startsWith('chrome-extension://') &&
      new URL(worker.url()).pathname === '/' + background;
    const worker =
      browser.serviceWorkers().find(isExtension) ??
      (await browser.waitForEvent('serviceworker', { predicate: isExtension, timeout: 20_000 }));
    ready({ origin: `chrome-extension://${new URL(worker.url()).hostname}` });
  } else {
    throw new Error('Unknown development component.');
  }
})();

try {
  await start;
} catch (error) {
  say('startup', error.message, process.stderr);
  process.exitCode = 1;
  await stop();
}
