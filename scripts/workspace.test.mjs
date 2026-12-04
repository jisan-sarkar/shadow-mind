import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import process from 'node:process';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { claim } from './leases.mjs';
import { freePort, nodeProcess } from './processes.mjs';

const devEnvironment = {
  ...process.env,
  NODE_ENV: 'development',
  HOST: '127.0.0.1',
  PORT: '3000',
  WS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
  AI_ENABLED: 'false',
  AI_MEDIA_ENABLED: 'false',
  AI_VISION_ENABLED: 'false',
  AI_LIVE_ENABLED: 'false',
};

function development(...args) {
  return developWith({}, ...args);
}

function developWith(environment, ...args) {
  return nodeProcess('development fixture', ['scripts/workspace.mjs', 'dev', ...args], {
    ipc: true,
    quiet: true,
    env: { ...devEnvironment, ...environment },
  });
}

async function waitForDevelopment(service) {
  for (let attempt = 0; attempt < 180; attempt++) {
    if (service.output.includes('[workspace] Ready.')) return;
    const exited = await Promise.race([service.closed.then(() => true), delay(250, false)]);
    assert.equal(exited, false, service.output);
  }
  assert.fail(`Development fixture did not become ready.\n${service.output}`);
}

async function stopDevelopment(services) {
  const results = await Promise.all(services.map((service) => service.stop(25_000)));
  results.forEach(({ code }, index) => assert.equal(code, 0, services[index].output));
  await Promise.all([3000, 5173, 5174].map((port) => freePort('fixture', '127.0.0.1', port)));
}

test('rejects a duplicate resource and releases a completed lease', async () => {
  const name = `workspace-test-${process.pid}`;
  const release = await claim([name]);
  try {
    await assert.rejects(claim([name]), /already in use/);
  } finally {
    release();
  }
  const replacement = await claim([name]);
  try {
    release();
    await assert.rejects(claim([name]), /already in use/);
  } finally {
    replacement();
  }
});

test(
  'recovers a crashed owner and grants overlapping claims to only one process',
  { timeout: 15_000 },
  async () => {
    const names = [`workspace-crash-${process.pid}`, `workspace-overlap-${process.pid}`];
    const fixture = `
    import { claim } from ${JSON.stringify(new URL('./leases.mjs', import.meta.url).href)};
    try {
      const release = await claim(process.argv.slice(1));
      process.once('disconnect', release);
      process.send('owned');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
      process.disconnect();
    }
  `;
    const launch = (resources) =>
      nodeProcess('lease fixture', ['--input-type=module', '--eval', fixture, ...resources], {
        ipc: true,
        quiet: true,
      });
    const outcome = (service) =>
      Promise.race([
        once(service.child, 'message').then(([message]) => message),
        service.closed.then(({ code }) => code),
      ]);
    const crashed = launch(names);
    try {
      assert.equal(await outcome(crashed), 'owned', crashed.output);
      crashed.child.kill('SIGKILL');
      await crashed.closed;
    } finally {
      await crashed.stop();
    }

    const contenders = [launch(names), launch([...names].reverse()), launch([names[0]])];
    try {
      const results = await Promise.all(contenders.map(outcome));
      assert.equal(results.filter((result) => result === 'owned').length, 1, String(results));
      assert.equal(results.filter((result) => result === 1).length, 2);
      await assert.rejects(claim([names[0]]), /already in use/);
    } finally {
      await Promise.all(contenders.map((service) => service.stop()));
    }
    (await claim(names))();
  },
);

test('port preflight identifies the occupied address without stopping its owner', async () => {
  const owner = createServer();
  owner.listen(0, '127.0.0.1');
  await once(owner, 'listening');
  const { port } = owner.address();
  try {
    await assert.rejects(
      freePort('fixture', '127.0.0.1', port),
      new RegExp(`fixture address 127\\.0\\.0\\.1:${port} is already in use`),
    );
    assert.equal(owner.listening, true);
  } finally {
    await new Promise((resolve) => owner.close(resolve));
  }
});

test('managed children receive a graceful IPC disconnect', { timeout: 10_000 }, async () => {
  const code = `
    process.on('disconnect', () => console.log('closed gracefully'));
    process.send('ready');
  `;
  const service = nodeProcess('fixture', ['--eval', code], { ipc: true, quiet: true });
  await once(service.child, 'message');
  const result = await service.stop();
  assert.equal(result.code, 0);
  assert.equal(service.output, 'closed gracefully');
});

test(
  'the browser-free stack starts, rejects duplicates, and releases its ports',
  {
    skip: process.env.SHADOW_MIND_CHECK_DEV !== '1',
    timeout: 90_000,
  },
  async () => {
    const stack = development('--no-browser');
    try {
      await waitForDevelopment(stack);
      const response = await globalThis.fetch('http://127.0.0.1:5173/health');
      assert.equal(response.ok, true);
      const duplicate = development('--no-browser');
      assert.notEqual((await duplicate.closed).code, 0);
      assert.match(duplicate.output, /already in use/);
    } finally {
      await stopDevelopment([stack]);
    }
  },
);

test(
  'starts each workspace component independently',
  { skip: process.env.SHADOW_MIND_CHECK_DEV !== '1', timeout: 90_000 },
  async () => {
    const shared = development('shared');
    const services = [shared];
    try {
      await waitForDevelopment(shared);
      services.push(
        development('server'),
        development('web'),
        development('extension', '--no-browser'),
      );
      await Promise.all(services.slice(1).map(waitForDevelopment));
      const responses = await Promise.all(
        [3000, 5173].map((port) => globalThis.fetch(`http://127.0.0.1:${port}/health`)),
      );
      for (const response of responses) assert.equal(response.ok, true);
      assert.match(services[3].output, /Unpacked extension at /);
    } finally {
      await stopDevelopment(services);
    }
  },
);

test(
  'loads the extension and admits its exact origin in combined development',
  { skip: process.env.SHADOW_MIND_CHECK_DEV_BROWSER !== '1', timeout: 90_000 },
  async () => {
    const linux = process.platform === 'linux';
    const stack = developWith(
      {
        DISPLAY: '',
        WAYLAND_DISPLAY: '',
        AI_ENABLED: 'true',
        AI_MEDIA_ENABLED: 'true',
        AI_VISION_ENABLED: 'true',
        AI_LIVE_ENABLED: 'true',
        AI_BASE_URL: 'http://127.0.0.1:9/v1',
        AI_LLM_MODEL: 'synthetic-model',
        VITE_ENABLE_MEDIA: 'false',
      },
      ...(linux ? [] : ['--headless']),
    );
    try {
      await waitForDevelopment(stack);
      if (linux) assert.match(stack.output, /No graphical display detected/);
      assert.match(stack.output, /media on · vision on · live answers on/);
      const companion = await globalThis.fetch('http://127.0.0.1:5173/live');
      assert.equal(companion.status, 200);
      const origin = /\[extension\] (chrome-extension:\/\/[a-p]{32})/.exec(stack.output)?.[1];
      assert(origin, stack.output);
      const { PROTOCOL_VERSION } = await import('../packages/shared/dist/index.js');
      const create = await globalThis.fetch('http://127.0.0.1:3000/api/sessions', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({ version: PROTOCOL_VERSION, intent: 'pair' }),
      });
      assert.equal(create.status, 201);
    } finally {
      await stopDevelopment([stack]);
    }
  },
);
