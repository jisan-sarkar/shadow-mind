import { existsSync, readFileSync, watch } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { pathToFileURL } from 'node:url';
import { claim } from './leases.mjs';
import {
  freePort,
  nodeProcess,
  root,
  say,
  serviceProcess,
  workspacePackage,
  workspaceProcess,
} from './processes.mjs';

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const [, , command, ...args] = process.argv;
const abort = new globalThis.AbortController();
const children = new Set();
const managed = ['shared', 'server', 'web', 'extension'];
const viewer = 'http://127.0.0.1:5173';
let failure;
let interrupted = false;

function shutdown(error) {
  failure ??= error;
  if (!abort.signal.aborted) abort.abort(error);
  void Promise.allSettled([...children].map((service) => service.stop()));
}

function interrupt() {
  interrupted = true;
  shutdown(new Error('Interrupted.'));
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, interrupt);
if (process.send) process.once('disconnect', interrupt);

function track(service, mustStay = false) {
  children.add(service);
  void service.closed.then(() => {
    children.delete(service);
    if (mustStay && !service.stopping && !abort.signal.aborted)
      shutdown(new Error(`${service.label} stopped unexpectedly.`));
  });
  return service;
}

async function run(label, args, options) {
  abort.signal.throwIfAborted();
  await track(workspaceProcess(label, args, options)).wait();
}

async function docker(args, { quiet = false } = {}) {
  // Allow Compose's finally cleanup to execute during shutdown.
  const task = track(serviceProcess('compose', 'docker', ['compose', ...args], { quiet }));
  try {
    await task.wait();
  } catch (error) {
    if (quiet)
      throw new Error(
        'Docker Compose is unavailable. Start Docker and check docker compose version.',
      );
    throw error;
  }
  return task.output;
}

async function checkDocker() {
  const version = await docker(['version', '--short'], { quiet: true });
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version);
  const [, major, minor, patch] = (match ?? []).map(Number);
  if (!match || major < 2 || (major === 2 && (minor < 24 || (minor === 24 && patch < 4))))
    throw new Error('Install Docker Compose 2.24.4 or newer.');
  const daemon = track(
    serviceProcess('docker', 'docker', ['info', '--format', '{{.ServerVersion}}'], { quiet: true }),
  );
  try {
    await daemon.wait();
  } catch {
    throw new Error('Docker is installed but the daemon is unavailable. Start Docker and retry.');
  }
}

async function bootstrap(browser = false, install = false) {
  if (!process.versions.node.startsWith('24.')) throw new Error('Shadow Mind requires Node.js 24.');
  const versionCheck = track(workspaceProcess('pnpm', ['--version'], { quiet: true }));
  await versionCheck.wait();
  const expected = manifest.packageManager.split('@')[1];
  if (versionCheck.output !== expected) throw new Error(`Use pnpm ${expected} from package.json.`);
  const release = await claim(['dependencies'], abort.signal, { wait: true });
  try {
    const dependencies = [
      join(root, 'node_modules', '.modules.yaml'),
      join(root, 'node_modules', '@playwright', 'test', 'package.json'),
      workspacePackage('server', 'node_modules', 'tsx', 'package.json'),
      workspacePackage('server', 'node_modules', 'sharp', 'package.json'),
      workspacePackage('web', 'node_modules', 'vite', 'package.json'),
      workspacePackage('extension', 'node_modules', 'wxt', 'package.json'),
      workspacePackage('shared', 'node_modules', 'zod', 'package.json'),
    ];
    const lock = join(root, 'pnpm-lock.yaml');
    if (!existsSync(lock))
      throw new Error('Restore the committed pnpm-lock.yaml before installing.');
    const installedLock = join(root, 'node_modules', '.pnpm', 'lock.yaml');
    const current =
      existsSync(installedLock) && readFileSync(lock).equals(readFileSync(installedLock));
    if (install || !current || dependencies.some((path) => !existsSync(path)))
      await run('dependencies', ['install', '--frozen-lockfile', '--strict-peer-dependencies']);
    if (browser) {
      const { chromium } = await import('@playwright/test');
      const executable = chromium.executablePath();
      if (!existsSync(executable))
        await run('chromium', ['exec', 'playwright', 'install', 'chromium']);
    }
  } finally {
    release();
  }
}

async function sharedBuild(force = true) {
  const release = await claim(['shared-build'], abort.signal, { wait: true });
  try {
    if (force || !existsSync(workspacePackage('shared', 'dist', 'index.js')))
      await run('shared', ['--filter', '@shadow-mind/shared', 'build']);
  } finally {
    release();
  }
}

function worker(name, parameters, env = process.env) {
  abort.signal.throwIfAborted();
  return track(
    nodeProcess(name, [join(root, 'scripts', 'dev-worker.mjs'), name, ...parameters], {
      ipc: true,
      env,
    }),
    name !== 'browser',
  );
}

async function ready(service, type = 'ready') {
  let onMessage;
  const message = new Promise((done) => {
    onMessage = (value) => {
      if (value.type === type) done(value);
    };
    service.child.on('message', onMessage);
  });
  const { AbortSignal } = globalThis;
  const deadline = AbortSignal.any([abort.signal, AbortSignal.timeout(60_000)]);
  let onAbort;
  const timed = new Promise((_, reject) => {
    onAbort = () => reject(new Error(`${service.label} did not become ready.`));
    if (deadline.aborted) onAbort();
    else deadline.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([
      message,
      timed,
      service.closed.then(() => {
        throw new Error(`${service.label} exited before startup completed.`);
      }),
    ]);
  } finally {
    service.child.off('message', onMessage);
    deadline.removeEventListener('abort', onAbort);
  }
}

async function readServerEnvironment(validate) {
  const file = workspacePackage('server', '.env');
  let source;
  try {
    source = await readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Cannot read apps/server/.env.');
  }
  const { parseEnv } = await import('node:util');
  const env = { ...parseEnv(source ?? ''), ...process.env };
  if (!validate) {
    return { config: { host: env.HOST ?? '127.0.0.1', port: port(env.PORT ?? '3000') } };
  }
  const { loadConfig } = await import(
    pathToFileURL(workspacePackage('server', 'src', 'config.ts')).href
  );
  const config = loadConfig(env);
  return { env, config, loadConfig };
}

function publicEnvironment(api, media) {
  return {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(AI_|WS_ALLOWED_ORIGINS$)/i.test(name)),
    ),
    SHADOW_MIND_DEV_API_URL: api,
    ...(media !== undefined && { VITE_ENABLE_MEDIA: String(media) }),
  };
}

async function development() {
  const selection = args.find((arg) => !arg.startsWith('-'));
  if (
    (selection && !managed.includes(selection)) ||
    args.some((arg) => ![selection, '--no-browser', '--headless'].includes(arg))
  )
    throw new Error('Unknown development option. Use --no-browser or --headless.');
  const services = new Set(selection ? [selection] : managed);
  const openBrowser = services.has('extension') && !args.includes('--no-browser');
  const missingDisplay =
    process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
  const headless = args.includes('--headless') || missingDisplay;
  const release = await claim(services, abort.signal);
  let restart;
  const watchers = [];
  try {
    await bootstrap(openBrowser);
    const backend =
      !selection || services.has('server') || services.has('web')
        ? await readServerEnvironment(services.has('server'))
        : undefined;
    const config = backend?.config;
    const host = config?.host;
    const loopback = ['127.0.0.1', 'localhost', '::1'].includes(host);
    if (!selection && (!loopback || config.nodeEnv !== 'development'))
      throw new Error('Combined development requires a loopback backend in development mode.');
    const api =
      config && loopback ? `http://${host === '::1' ? '[::1]' : host}:${config.port}` : '';
    const clientEnv = publicEnvironment(api, selection ? undefined : config.aiPolicy.media);
    const ports = [];
    if (services.has('server')) ports.push(['backend', host, config.port]);
    if (services.has('web')) ports.push(['companion', '127.0.0.1', 5173]);
    if (services.has('extension')) ports.push(['WXT', '127.0.0.1', 5174]);
    if (new Set(ports.map(([, , port]) => port)).size !== ports.length)
      throw new Error('The configured backend port overlaps the companion or WXT port.');
    await Promise.all(ports.map(([label, address, port]) => freePort(label, address, port)));
    if (!selection || selection !== 'shared') await sharedBuild(!selection);
    if (services.has('shared')) {
      await ready(worker('shared', []));
    }

    let browser;
    let extensionOrigin;
    if (services.has('extension')) {
      const extension = await ready(worker('extension', [], clientEnv));
      say('extension', `Unpacked extension at ${extension.path}`);
      if (openBrowser) {
        if (missingDisplay && !args.includes('--headless'))
          say('browser', 'No graphical display detected. Starting Chromium headless.');
        browser = worker(
          'browser',
          [extension.path, extension.background, String(headless)],
          clientEnv,
        );
        extensionOrigin = (await ready(browser)).origin;
        say('extension', extensionOrigin);
      }
    }

    let server;
    if (services.has('server')) {
      const env = { ...backend.env, SHADOW_MIND_SUPERVISED: '1' };
      if (!selection) {
        env.WS_ALLOWED_ORIGINS = [
          ...new Set([
            ...config.wsAllowedOrigins,
            viewer,
            ...(extensionOrigin ? [extensionOrigin] : []),
          ]),
        ].join(',');
        backend.loadConfig(env);
      }
      const startServer = async () => {
        abort.signal.throwIfAborted();
        server = track(
          nodeProcess('backend', ['--import', 'tsx', 'src/index.ts'], {
            cwd: workspacePackage('server'),
            env,
            ipc: true,
            shutdownMs: config.shutdownTimeoutMs + 1000,
          }),
          true,
        );
        await ready(server);
      };
      await startServer();
      let reloading = false;
      const schedule = () => {
        clearTimeout(restart);
        restart = setTimeout(async () => {
          if (reloading || abort.signal.aborted) return;
          reloading = true;
          try {
            say('backend', 'Reloading after a source change.');
            await server.stop();
            if (!abort.signal.aborted) await startServer();
          } catch (error) {
            if (!abort.signal.aborted) shutdown(error);
          } finally {
            reloading = false;
          }
        }, 350);
      };
      for (const target of [
        workspacePackage('server', 'src'),
        workspacePackage('shared', 'dist'),
      ]) {
        const watcher = watch(target, { recursive: true }, schedule);
        watcher.on('error', () => shutdown(new Error('A development file watcher stopped.')));
        watchers.push(watcher);
      }
    }
    if (services.has('web')) {
      await ready(worker('web', ['5173'], clientEnv));
      say('companion', viewer + '/live');
      if (browser) {
        const opened = ready(browser, 'opened');
        browser.child.send({ type: 'navigate', url: viewer + '/live' });
        await opened;
      }
    }
    if (browser) {
      void browser.closed.then(({ code }) => {
        if (!abort.signal.aborted)
          say(
            'browser',
            code === 0
              ? 'Chromium closed. The development services are still running.'
              : 'Chromium stopped. The development services are still running.',
          );
      });
    }
    if (!selection) {
      const { media, vision, live } = config.aiPolicy;
      say(
        'workspace',
        `Local capabilities · media ${media ? 'on' : 'off'} · vision ${vision ? 'on' : 'off'} · live answers ${live ? 'on' : 'off'}`,
      );
    }
    say('workspace', 'Ready. Press Ctrl+C to stop.');
    if (!abort.signal.aborted)
      await new Promise((done) => abort.signal.addEventListener('abort', done, { once: true }));
  } finally {
    clearTimeout(restart);
    for (const watcher of watchers) watcher.close();
    await Promise.allSettled([...children].map((service) => service.stop()));
    release();
  }
}

function port(value) {
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw new Error('Test ports must be integers from 1 to 65535.');
  return Number(value);
}

async function nativeTest() {
  const serverPort = port(process.env.SHADOW_MIND_TEST_SERVER_PORT ?? '3000');
  const viewerPort = port(process.env.SHADOW_MIND_TEST_VIEWER_PORT ?? '5173');
  if (![3000, 8080].includes(serverPort) || serverPort === viewerPort)
    throw new Error('Native tests require backend port 3000 or 8080 and a different viewer port.');
  const release = await claim(['native-test'], abort.signal);
  let web;
  try {
    await Promise.all([
      freePort('native backend', '127.0.0.1', serverPort),
      freePort('native companion', '127.0.0.1', viewerPort),
    ]);
    await sharedBuild();
    await run('backend build', ['--filter', '@shadow-mind/server', 'build']);
    const env = {
      ...publicEnvironment(''),
      SHADOW_MIND_TEST_SERVER_PORT: String(serverPort),
      SHADOW_MIND_TEST_VIEWER_PORT: String(viewerPort),
      SHADOW_MIND_TEST_EXTENSION_OUT_DIR: '.output/native',
      VITE_APPROVED_CAPTURE_ORIGINS: 'https://shadow-mind-audio.test',
      VITE_ENABLE_MEDIA: 'true',
      VITE_SERVER_ORIGIN: '',
      VITE_SERVER_PORT: String(serverPort),
    };
    await run(
      'extension fixture',
      [
        '--filter',
        '@shadow-mind/extension',
        'exec',
        'wxt',
        'build',
        '--mode',
        'test',
        '--level',
        'error',
      ],
      { env },
    );
    web = worker('fixture-web', [String(viewerPort)], env);
    await ready(web);
    await track(
      nodeProcess(
        'native Chromium',
        [join(root, 'tests', 'native', 'chrome.ts'), ...args.filter((arg) => arg === '--headed')],
        { env, ipc: true },
      ),
    ).wait();
  } finally {
    await web?.stop();
    release();
  }
}

async function composeSmoke() {
  const { mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const smokePort = port(process.env.SHADOW_MIND_SMOKE_PORT ?? '18080');
  await freePort('Compose smoke gateway', '127.0.0.1', smokePort);
  await checkDocker();
  const directory = await mkdtemp(join(tmpdir(), 'shadow-mind-compose-'));
  const override = join(directory, 'smoke.yaml');
  const project = [
    '--project-directory',
    root,
    '-p',
    `shadow-mind-smoke-${process.pid}`,
    '-f',
    join(root, 'compose.yaml'),
    '-f',
    override,
  ];
  try {
    await writeFile(
      override,
      `services:\n  server:\n    env_file: !reset []\n    environment:\n      AI_ENABLED: 'false'\n      AI_MEDIA_ENABLED: 'false'\n      AI_VISION_ENABLED: 'false'\n      AI_LIVE_ENABLED: 'false'\n      WS_ALLOWED_ORIGINS: 'http://127.0.0.1:${smokePort},chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'\n  web:\n    ports: !override ['127.0.0.1:${smokePort}:80']\n`,
    );
    await docker([...project, 'up', '--build', '-d', '--wait', '--wait-timeout', '90']);
    await sharedBuild(false);
    await run('compose smoke', [
      '--filter',
      '@shadow-mind/server',
      'exec',
      'tsx',
      'tests/compose-smoke.ts',
      `http://127.0.0.1:${smokePort}`,
    ]);
  } finally {
    try {
      await docker([...project, 'down', '--remove-orphans', '--rmi', 'local', '--volumes']);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

async function browserTests() {
  await Promise.all([
    freePort('Playwright backend', '127.0.0.1', 3010),
    freePort('Playwright companion', '127.0.0.1', 5180),
  ]);
  await run('playwright', [
    'exec',
    'playwright',
    'test',
    ...args.filter((arg) => arg !== '--full'),
  ]);
}

async function main() {
  if (command === 'dev') return development();
  if (command === 'clean') {
    const release = await claim(
      [...managed, 'shared-build', 'dependencies', 'native-test', 'checks'],
      abort.signal,
    );
    try {
      for (const output of [
        'apps/server/dist',
        'apps/web/dist',
        'apps/extension/.output',
        'apps/extension/.wxt',
        'packages/shared/dist',
        'playwright-report',
        'test-results',
        'coverage',
        'apps/server/coverage',
        'apps/web/coverage',
        'apps/extension/coverage',
        'packages/shared/coverage',
      ])
        await rm(join(root, output), { recursive: true, force: true });
      say('workspace', 'Removed generated build and test artifacts.');
    } finally {
      release();
    }
    return;
  }
  if (command?.startsWith('compose:')) {
    await checkDocker();
    if (command === 'compose:up') {
      const ownGateway = await docker(['ps', '--status', 'running', '-q', 'web'], { quiet: true });
      if (!ownGateway) await freePort('Compose gateway', '127.0.0.1', 8080);
      return docker(['up', '--build', '-d', '--wait']);
    }
    if (command === 'compose:down') return docker(['down', '--remove-orphans']);
    if (command === 'compose:logs') return docker(['logs', '--follow']);
    throw new Error('Unknown Compose command.');
  }

  const release =
    command === 'bootstrap'
      ? () => {}
      : await claim(
          ['checks', ...(['build', 'typecheck', 'validate'].includes(command) ? managed : [])],
          abort.signal,
        );
  try {
    await bootstrap(
      ['bootstrap', 'test:e2e', 'test:native', 'test:compose', 'validate'].includes(command),
      command === 'bootstrap',
    );
    if (command === 'bootstrap') return say('workspace', 'Ready to run pnpm dev.');
    if (command === 'test:native') return await nativeTest();
    if (command === 'test:compose') return await composeSmoke();
    if (command === 'build') return await run('build', ['-r', 'run', 'build']);
    await sharedBuild();
    if (command === 'typecheck') return await run('types', ['-r', 'run', 'typecheck']);
    if (command === 'test') {
      await run('tests', ['-r', 'run', 'test']);
      await track(
        nodeProcess('workspace tests', ['--test', join(root, 'scripts', 'workspace.test.mjs')]),
      ).wait();
      return;
    }
    if (command === 'test:e2e') return await browserTests();
    if (command !== 'validate') throw new Error('Unknown workspace command.');
    await run('format', ['format:check']);
    await run('lint', ['lint']);
    await run('types', ['-r', 'run', 'typecheck']);
    await run('build', ['-r', 'run', 'build']);
    await run('tests', ['-r', 'run', 'test']);
    await track(
      nodeProcess('workspace tests', ['--test', join(root, 'scripts', 'workspace.test.mjs')]),
    ).wait();
    await browserTests();
    if (args.includes('--full')) {
      await nativeTest();
      await composeSmoke();
    }
  } finally {
    release();
  }
}

try {
  await main();
} catch (error) {
  shutdown(failure ?? error);
} finally {
  await Promise.allSettled([...children].map((service) => service.stop()));
}
if (failure && !interrupted) {
  say('workspace', failure.message, process.stderr);
  process.exitCode = 1;
}
if (process.connected) process.disconnect?.();
