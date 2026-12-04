import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { root } from './processes.mjs';

const directory = join(root, '.shadow-mind-run');
const filename = join(directory, 'leases.sqlite');

function active(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function withDatabase(operation) {
  const database = new DatabaseSync(filename, { timeout: 4_000 });
  try {
    return operation(database);
  } finally {
    database.close();
  }
}

function tryClaim(resources, owner) {
  return withDatabase((database) => {
    // The transaction publishes all owners together and rolls back if the process dies mid-claim.
    database.exec('BEGIN IMMEDIATE');
    database.exec(`CREATE TABLE IF NOT EXISTS leases (
      resource TEXT PRIMARY KEY, pid INTEGER NOT NULL, owner TEXT NOT NULL
    ) STRICT`);
    const lookup = database.prepare('SELECT pid FROM leases WHERE resource = ?');
    const occupied = resources.find((resource) => {
      const entry = lookup.get(resource);
      return entry && active(entry.pid);
    });
    if (occupied === undefined) {
      const write = database.prepare(`INSERT INTO leases (resource, pid, owner) VALUES (?, ?, ?)
        ON CONFLICT(resource) DO UPDATE SET pid = excluded.pid, owner = excluded.owner`);
      for (const resource of resources) write.run(resource, process.pid, owner);
    }
    database.exec('COMMIT');
    return occupied;
  });
}

export async function claim(names, signal, { wait = false } = {}) {
  const resources = [...new Set(names)];
  const owner = randomUUID();
  mkdirSync(directory, { recursive: true });
  while (true) {
    signal?.throwIfAborted();
    const occupied = tryClaim(resources, owner);
    if (occupied === undefined)
      return () =>
        withDatabase((database) =>
          database.prepare('DELETE FROM leases WHERE owner = ?').run(owner),
        );
    if (!wait)
      throw new Error(
        `${occupied} is already in use by a workspace command. Stop it before retrying.`,
      );
    await delay(100, undefined, { signal });
  }
}
