import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHistorySettings } from '@shadow-mind/shared';
import { Archive } from '../src/history/archive.js';
import { search } from '../src/history/queries.js';

const path = await mkdtemp(join(tmpdir(), 'shadow-history-benchmark-'));
const archive = new Archive(path);
try {
  const owner = archive.authorized(archive.redeem(archive.access(randomBytes(32).toString('hex'))));
  archive.settings(owner, { ...defaultHistorySettings, historyDays: 30 });
  const timestamp = Date.now();
  for (let session = 0; session < 60; session++) {
    archive.write(owner, {
      id: randomUUID(),
      title: `Synthetic archive ${session}`,
      status: 'completed',
      startedAt: timestamp,
      endedAt: timestamp,
      durationMs: 1,
      mode: 'automatic',
      cards: Array.from({ length: 25 }, (_, row) => ({
        id: randomUUID(),
        question: `Synthetic cache question ${row}`,
        text: `OrchidCache ${session} discusses eviction and retry budgets. `.repeat(16),
        createdAt: timestamp,
        status: 'completed',
      })),
      transcript: Array.from({ length: 120 }, (_, row) => ({
        id: randomUUID(),
        text: `Transcript ${row} · synthetic cache example `.repeat(5),
        final: true,
        timestamp,
        source: 'caption',
        speaker: 'unknown',
      })),
    });
  }
  archive.flush();
  const time = (query: string) => {
    const samples = Array.from({ length: 30 }, () => {
      const start = performance.now();
      search(archive, owner, { type: 'list', query });
      return performance.now() - start;
    }).sort((a, b) => a - b);
    return Math.round(samples[Math.ceil(samples.length * 0.95) - 1]! * 10) / 10;
  };
  console.log(
    JSON.stringify({
      sessions: 60,
      answersPerSession: 25,
      transcriptPerSession: 120,
      repetitions: 30,
      metadataOnlyP95Ms: time(''),
      noMatchP95Ms: time('quartz-inventory-absent'),
    }),
  );
} finally {
  archive.close();
  await rm(path, { recursive: true, force: true });
}
