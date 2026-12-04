import { spawn } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { createServer } from 'node:net';
import { basename, delimiter, join, resolve } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath, URL } from 'node:url';
import { clearTimeout, setImmediate, setTimeout } from 'node:timers';

export const root = fileURLToPath(new URL('../', import.meta.url));
const windows = process.platform === 'win32';

export function say(label, message, output = process.stdout) {
  output.write(`[${label}] ${message}\n`);
}

function pnpmCommand(args) {
  const entry = process.env.npm_execpath;
  if (entry && /^pnpm(?:[-.].*)?\.(?:c|m)?js$/i.test(basename(entry)))
    return [process.execPath, [entry, ...args]];
  if (!windows) return ['pnpm', args];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const name of ['pnpm.exe', 'pnpm.cmd']) {
      const path = resolve(dir, name);
      try {
        accessSync(path, constants.F_OK);
      } catch {
        continue;
      }
      if (name.endsWith('.exe')) return [path, args];
      // cmd's variable expansion is active even inside quotes.
      if ([path, ...args].some((arg) => /["%\r\n!]/.test(arg)))
        throw new Error('Use the pnpm executable for arguments containing quotes, %, or !.');
      return [
        process.env.ComSpec ?? 'cmd.exe',
        ['/d', '/s', '/v:off', '/c', `"${[path, ...args].map((arg) => `"${arg}"`).join(' ')}"`],
        { windowsVerbatimArguments: true },
      ];
    }
  }
  throw new Error('pnpm was not found on PATH.');
}

export function workspaceProcess(label, args, options) {
  const [file, parameters, spawnOptions] = pnpmCommand(args);
  return serviceProcess(label, file, parameters, { ...options, ...spawnOptions });
}

export function nodeProcess(label, args, options) {
  return serviceProcess(label, process.execPath, args, options);
}

export function serviceProcess(label, file, args, options = {}) {
  const { ipc = false, quiet = false, shutdownMs = 12_000, ...spawnOptions } = options;
  const child = spawn(file, args, {
    cwd: root,
    detached: !windows,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])],
    ...spawnOptions,
  });
  let stopping;
  let exited = false;
  let text = '';
  const closed = new Promise((resolveExit) => {
    child.once('error', (error) => {
      if (!quiet) say(label, error.message, process.stderr);
      if (!child.pid) resolveExit({ code: null, signal: null });
    });
    child.once('exit', (code, signal) => {
      exited = true;
      // Let piped stdout deliver its final lines after the child exits.
      setImmediate(() => resolveExit({ code, signal }));
    });
  });
  for (const [stream, output] of [
    [child.stdout, process.stdout],
    [child.stderr, process.stderr],
  ]) {
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    lines.on('line', (line) => {
      if (quiet) text += line + '\n';
      else say(label, line, output);
    });
  }
  const signalTree = (signal) => {
    if (!child.pid) return Promise.resolve();
    if (windows) {
      if (exited) return Promise.resolve();
      return new Promise((done) => {
        const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], {
          stdio: 'ignore',
          windowsHide: true,
        });
        killer.once('error', done);
        killer.once('close', done);
      });
    }
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') say(label, 'Could not signal the process group.', process.stderr);
    }
    return Promise.resolve();
  };
  return {
    label,
    child,
    closed,
    get output() {
      return text.trim();
    },
    get stopping() {
      return Boolean(stopping);
    },
    async wait() {
      const { code, signal } = await closed;
      if (code !== 0) throw new Error(`${label} failed (${signal ?? code ?? 'could not start'}).`);
    },
    stop(grace = shutdownMs) {
      return (stopping ??= (async () => {
        if (exited || !child.pid) return closed;
        if (child.connected) child.disconnect();
        else await signalTree('SIGTERM');
        let timer;
        try {
          const done = await Promise.race([
            closed.then(() => true),
            new Promise((resolve) => {
              timer = setTimeout(() => resolve(false), grace);
            }),
          ]);
          if (!done) await signalTree('SIGKILL');
          return closed;
        } finally {
          clearTimeout(timer);
        }
      })());
    },
  };
}

export async function freePort(label, host, port) {
  // Bind exclusively to the actual configured address. Vite and WXT also use strict ports.
  const server = createServer();
  await new Promise((ready, reject) => {
    server.once('error', (error) => {
      const issue =
        error.code === 'EADDRINUSE' ? 'is already in use' : `cannot be bound (${error.code})`;
      reject(new Error(`${label} address ${host}:${port} ${issue}.`));
    });
    server.listen({ host, port, exclusive: true }, () => server.close(ready));
  });
}

export function workspacePackage(name, ...path) {
  return join(root, name === 'shared' ? 'packages' : 'apps', name, ...path);
}
