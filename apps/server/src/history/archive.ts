import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import {
  archivedSessionSchema,
  defaultHistorySettings,
  historySettingsSchema,
  maxArchivedAnswers,
  maxArchivedTranscript,
  millisecondsPerDay,
  usageRecordSchema,
} from '@shadow-mind/shared';
import type { ArchivedSession, HistorySettings, LiveSnapshot } from '@shadow-mind/shared';
import { KnowledgeStorage } from '../knowledge/storage.js';
import { AppError } from '../lib/errors.js';
import { Meter, priceUsage } from './usage.js';

const maxSessions = 60;
const maxUsage = 2000;
const archiveEntry = archivedSessionSchema
  .omit({ cards: true, transcript: true, summary: true, meeting: true, actions: true })
  .extend({
    answers: z.number().int().nonnegative(),
    transcripts: z.number().int().nonnegative(),
  });
const manifestSchema = z.strictObject({
  version: z.literal(1),
  settings: historySettingsSchema,
  entries: z.array(archiveEntry).max(maxSessions),
  usage: z.array(usageRecordSchema).max(maxUsage),
  counts: z.strictObject({ date: z.string(), requests: z.number().nonnegative() }),
});
type Manifest = z.infer<typeof manifestSchema>;
type Owner = {
  id: string;
  key: Buffer;
  credential: string;
  manifest: Manifest;
  dirty: boolean;
  usageAfter: number;
};
type Capture = {
  owner: Owner;
  started: number;
  status: ArchivedSession['status'];
  at: number;
  duration: number;
  count: number;
  ignored: boolean;
  transcriptAfter: number;
  update?: { live: LiveSnapshot; mode: ArchivedSession['mode']; profile?: string };
};
type DashboardScope = 'context' | 'ai';
type DashboardGrant = { owner: Owner; until: number; scope?: DashboardScope };

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}
function entryOf(session: ArchivedSession): Manifest['entries'][number] {
  const entry = archiveEntry.omit({ answers: true, transcripts: true }).strip().parse(session);
  return { ...entry, answers: session.cards.length, transcripts: session.transcript.length };
}
function titleOf(value?: string) {
  return (
    value
      ?.replace(/\s+/gu, ' ')
      .trim()
      .slice(0, 140)
      .replace(/[\uD800-\uDBFF]$/u, '') || 'Untitled session'
  );
}
function mergeById<Item extends { id: string }>(prior: readonly Item[], updates: readonly Item[]) {
  return [...new Map([...prior, ...updates].map((item) => [item.id, item])).values()];
}
const expired = (timestamp: number, days: number, now: number) =>
  days === 0 || (days > 0 && now - timestamp >= days * millisecondsPerDay);

export class Archive {
  readonly #root: KnowledgeStorage;
  readonly #captures = new Map<string, Capture>();
  readonly #owners = new Map<string, Owner>();
  readonly #grants = new Map<string, DashboardGrant>();
  readonly #oneTime = new Map<string, DashboardGrant>();
  readonly #timer: ReturnType<typeof setInterval>;

  readonly meter = new Meter((id) => {
    const capture = this.#captures.get(id);
    return capture && this.tracker(capture.owner, id);
  });

  constructor(
    private readonly directory: string,
    private readonly report: () => void = () => {},
  ) {
    this.#root = new KnowledgeStorage(join(directory, 'index'));
    this.#timer = setInterval(() => this.flush(), 5000).unref();
  }

  private owner(credential: string): Owner {
    const id = hash('history-owner:' + credential);
    const existing = this.#owners.get(id);
    if (existing) return existing;
    const key = Buffer.from(hash('history-encryption:' + credential), 'hex');
    const raw = this.#root.load(id, key);
    const manifest =
      raw === undefined
        ? ({
            version: 1,
            settings: defaultHistorySettings,
            entries: [],
            usage: [],
            counts: { date: '', requests: 0 },
          } satisfies Manifest)
        : manifestSchema.parse(raw);
    const owner = { id, key, credential, manifest, dirty: false, usageAfter: 0 };
    if (this.#owners.size >= 64) this.flush();
    if (this.#owners.size >= 64) throw new AppError('BACKPRESSURE');
    this.#owners.set(id, owner);
    this.prune(owner);
    return owner;
  }

  // The installation credential is an owner capability, not an invitation or dashboard ticket.
  installation(credential: string) {
    const owner = this.owner(credential);
    this.prune(owner);
    return owner;
  }

  isActive(id: string) {
    return this.#captures.has(id);
  }

  access(credential: string, scope?: DashboardScope) {
    this.expireGrants();
    if (this.#oneTime.size >= 64) throw new AppError('BACKPRESSURE');
    const ticket = randomBytes(32).toString('hex');
    this.#oneTime.set(hash(ticket), {
      owner: this.owner(credential),
      until: Date.now() + 60_000,
      ...(scope && { scope }),
    });
    return ticket;
  }

  redeem(ticket: string) {
    this.expireGrants();
    const entry = this.#oneTime.get(hash(ticket));
    if (!entry) throw new AppError('UNAUTHENTICATED');
    if (this.#grants.size >= 128) throw new AppError('BACKPRESSURE');
    this.#oneTime.delete(hash(ticket));
    const token = randomBytes(32).toString('hex');
    this.#grants.set(hash(token), { ...entry, until: Date.now() + 60 * 60_000 });
    return token;
  }

  authorized(token: string, scope?: DashboardScope) {
    const grant = this.#grants.get(hash(token));
    if (!grant || grant.until <= Date.now()) throw new AppError('UNAUTHENTICATED');
    if (scope && grant.scope !== scope) throw new AppError('FORBIDDEN');
    this.prune(grant.owner);
    return grant.owner;
  }

  bind(id: string, credential: string) {
    if (this.#captures.has(id)) return;
    const owner = this.owner(credential);
    const now = Date.now();
    this.#captures.set(id, {
      owner,
      started: now,
      status: 'paused',
      at: now,
      duration: 0,
      count: 0,
      ignored: owner.manifest.settings.historyDays === 0,
      transcriptAfter: now,
    });
  }

  state(id: string, active: boolean) {
    const row = this.#captures.get(id);
    if (!row) return;
    const now = Date.now();
    if (row.status === 'active') row.duration += now - row.at;
    row.at = now;
    row.status = active ? 'active' : 'paused';
  }

  observe(id: string, live: LiveSnapshot, mode: ArchivedSession['mode'], profile?: string) {
    const row = this.#captures.get(id);
    if (!row || row.ignored || row.owner.manifest.settings.historyDays === 0) return;
    row.update = { live, mode, ...(profile && { profile }) };
  }

  end(id: string, completed: boolean) {
    const capture = this.#captures.get(id);
    if (!capture) return;
    this.#captures.delete(id);
    this.#safe(() => this.checkpoint(id, capture, completed ? 'completed' : 'interrupted'));
  }

  private store(owner: Owner) {
    return new KnowledgeStorage(join(this.directory, 'sessions', owner.id), maxSessions + 1);
  }

  private checkpoint(id: string, capture: Capture, status = capture.status) {
    const { owner, update } = capture;
    if (capture.ignored || owner.manifest.settings.historyDays === 0) return;
    const existing = owner.manifest.entries.find((entry) => entry.id === id);
    if (!update && (!existing || !status || status === existing.status)) return;
    const newTranscript = owner.manifest.settings.transcripts
      ? (update?.live.conversation?.entries ?? []).filter(
          (entry) => entry.final && entry.timestamp >= capture.transcriptAfter,
        )
      : [];
    if (!existing && !update?.live.cards.length && !newTranscript.length) return;
    const previous = existing && this.read(owner, id);
    const now = Date.now();
    const ended = status !== 'active' && status !== 'paused';
    this.write(owner, {
      id,
      title:
        previous?.title ?? titleOf(update?.live.cards.at(-1)?.question ?? newTranscript[0]?.text),
      startedAt: capture.started,
      endedAt: ended ? now : null,
      durationMs: capture.duration + (capture.status === 'active' ? now - capture.at : 0),
      status:
        status === 'completed' &&
        update?.live.cards.length &&
        update.live.cards.every((card) => card.status === 'failed')
          ? 'failed'
          : status,
      mode: update?.mode ?? previous?.mode ?? 'automatic',
      ...(update?.profile
        ? { profile: update.profile }
        : previous?.profile && !update
          ? { profile: previous.profile }
          : {}),
      cards: mergeById(previous?.cards ?? [], update?.live.cards ?? [])
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, maxArchivedAnswers)
        .map((card) =>
          ended && card.status === 'streaming' ? { ...card, status: 'cancelled' } : card,
        ),
      transcript: mergeById(previous?.transcript ?? [], newTranscript)
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-maxArchivedTranscript),
      ...(previous?.summary && { summary: previous.summary }),
      ...(previous?.meeting && { meeting: previous.meeting }),
      ...(previous?.actions && { actions: previous.actions }),
    });
    delete capture.update;
  }

  read(owner: Owner, id: string): ArchivedSession {
    if (!owner.manifest.entries.some((entry) => entry.id === id))
      throw new AppError('SESSION_UNAVAILABLE');
    const raw = this.store(owner).load(hash(id), owner.key);
    if (!raw) throw new AppError('SESSION_UNAVAILABLE');
    const parsed = archivedSessionSchema.parse(raw);
    return !this.#captures.has(id) && !parsed.endedAt
      ? { ...parsed, status: 'interrupted' }
      : parsed;
  }

  write(owner: Owner, session: ArchivedSession) {
    const manifest = owner.manifest;
    while (
      manifest.entries.length >= maxSessions &&
      !manifest.entries.some(({ id }) => id === session.id)
    ) {
      const oldest = [...manifest.entries].reverse().find(({ id }) => !this.#captures.has(id));
      if (!oldest) throw new AppError('BACKPRESSURE');
      this.delete(owner, [oldest.id]);
    }
    this.store(owner).save(hash(session.id), owner.key, session);
    manifest.entries = [
      entryOf(session),
      ...manifest.entries.filter(({ id }) => id !== session.id),
    ];
    owner.dirty = true;
  }

  settings(owner: Owner, value?: HistorySettings) {
    if (value) {
      if (value.transcripts && !owner.manifest.settings.transcripts)
        for (const capture of this.#captures.values())
          if (capture.owner === owner) capture.transcriptAfter = Date.now();
      if (value.historyDays === 0)
        for (const capture of this.#captures.values())
          if (capture.owner === owner) {
            capture.ignored = true;
            delete capture.update;
          }
      if (value.usageDays === 0 && owner.manifest.settings.usageDays !== 0)
        owner.usageAfter = Date.now();
      owner.manifest.settings = value;
      owner.dirty = true;
      this.prune(owner);
      this.save(owner);
    }
    return owner.manifest.settings;
  }

  entries(owner: Owner) {
    return owner.manifest.entries.map((entry) =>
      !entry.endedAt && !this.#captures.has(entry.id)
        ? { ...entry, status: 'interrupted' as const }
        : entry,
    );
  }

  usage(owner: Owner) {
    return owner.manifest.usage;
  }

  delete(owner: Owner, ids: readonly string[]) {
    for (const id of ids) {
      const capture = this.#captures.get(id);
      if (capture?.owner === owner) {
        capture.ignored = true;
        delete capture.update;
      }
      if (!owner.manifest.entries.some((entry) => entry.id === id)) continue;
      this.store(owner).remove(hash(id));
      owner.manifest.entries = owner.manifest.entries.filter((entry) => entry.id !== id);
      owner.dirty = true;
    }
  }

  clear(owner: Owner, scope: 'sessions' | 'transcripts' | 'usage') {
    if (scope === 'usage') {
      owner.manifest.usage = [];
      owner.usageAfter = Date.now();
      owner.dirty = true;
    }
    if (scope === 'sessions') {
      for (const capture of this.#captures.values())
        if (capture.owner === owner) {
          capture.ignored = true;
          delete capture.update;
        }
      this.delete(
        owner,
        owner.manifest.entries.map(({ id }) => id),
      );
    }
    if (scope === 'transcripts') {
      owner.manifest.settings = { ...owner.manifest.settings, transcripts: false };
      for (const capture of this.#captures.values())
        if (capture.owner === owner) capture.transcriptAfter = Date.now();
      for (const { id } of [...owner.manifest.entries]) {
        const row = this.read(owner, id);
        if (row.practice) continue;
        const { summary, meeting, actions, ...session } = row;
        if (summary !== undefined || meeting || actions || row.transcript.length) {
          const answerTitle = titleOf(row.cards.at(-1)?.question);
          const transcriptTitle =
            row.title !== answerTitle &&
            row.transcript.some(({ text }) => titleOf(text) === row.title);
          this.write(owner, {
            ...session,
            ...(transcriptTitle && { title: answerTitle }),
            transcript: [],
            ...(actions && {
              actions: actions.filter((item) => item.origin === 'manual' && !item.citation),
            }),
          });
        }
      }
      owner.dirty = true;
    }
    this.save(owner);
  }

  tracker(owner: Owner, id?: string, counter?: { count: number }): UsageTrackerForArchive {
    const bound = id ? this.#captures.get(id) : undefined;
    const capture = bound?.owner === owner ? bound : counter;
    return {
      settings: () => owner.manifest.settings,
      before: () => {
        const { settings, counts } = owner.manifest;
        const date = new Date().toISOString().slice(0, 10);
        if (counts.date !== date) {
          counts.date = date;
          counts.requests = 0;
        }
        this.limit(owner, capture, date);
        if (capture) capture.count++;
        if (settings.dailyLimit) {
          counts.requests++;
          owner.dirty = true;
        }
      },
      record: (row, prices) => {
        const current = this.#owners.get(owner.id) ?? owner;
        if (current.manifest.settings.usageDays === 0 || row.at < current.usageAfter) return;
        current.manifest.usage.push(priceUsage(row, prices));
        if (current.manifest.usage.length > maxUsage)
          current.manifest.usage.splice(0, current.manifest.usage.length - maxUsage);
        current.dirty = true;
        this.#owners.set(current.id, current);
      },
    };
  }

  enforce(id: string) {
    const capture = this.#captures.get(id);
    if (capture) this.limit(capture.owner, capture, new Date().toISOString().slice(0, 10));
  }

  private limit(owner: Owner, capture: { count: number } | undefined, date: string) {
    const { settings, counts } = owner.manifest;
    if (
      (settings.dailyLimit && counts.date === date && counts.requests >= settings.dailyLimit) ||
      (settings.sessionLimit && capture && capture.count >= settings.sessionLimit)
    )
      throw new AppError('USAGE_LIMIT');
  }

  private prune(owner: Owner) {
    const now = Date.now();
    const settings = owner.manifest.settings;
    this.delete(
      owner,
      owner.manifest.entries
        .filter(
          (entry) =>
            (settings.historyDays === 0 || !this.#captures.has(entry.id)) &&
            expired(entry.endedAt ?? entry.startedAt, settings.historyDays, now),
        )
        .map(({ id }) => id),
    );
    const usage = owner.manifest.usage.filter((row) => !expired(row.at, settings.usageDays, now));
    if (usage.length !== owner.manifest.usage.length) {
      owner.manifest.usage = usage;
      owner.dirty = true;
    }
  }

  private save(owner: Owner) {
    if (!owner.dirty) return;
    this.#root.save(owner.id, owner.key, owner.manifest);
    owner.dirty = false;
  }

  private expireGrants() {
    const now = Date.now();
    for (const grants of [this.#grants, this.#oneTime])
      for (const [key, value] of grants) if (value.until <= now) grants.delete(key);
  }

  #safe(action: () => void) {
    try {
      action();
    } catch {
      this.report();
    }
  }

  flush() {
    this.expireGrants();
    for (const [id, capture] of this.#captures) this.#safe(() => this.checkpoint(id, capture));
    const inUse = new Set(
      [...this.#captures.values(), ...this.#grants.values(), ...this.#oneTime.values()].map(
        ({ owner }) => owner.id,
      ),
    );
    for (const [id, owner] of this.#owners)
      this.#safe(() => {
        this.prune(owner);
        this.save(owner);
        if (!inUse.has(id)) this.#owners.delete(id);
      });
  }

  close() {
    clearInterval(this.#timer);
    this.flush();
  }
}
type UsageTrackerForArchive = import('./usage.js').UsageTracker;
