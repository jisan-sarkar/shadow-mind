import type { ArchivedSession, HistoryCommand, UsageRecord } from '@shadow-mind/shared';
import type { Archive } from './archive.js';

type Owner = ReturnType<Archive['authorized']>;
type List = Extract<HistoryCommand, { type: 'list' }>;
const lower = (text: string) => text.normalize('NFKC').toLocaleLowerCase();
export function inRange(at: number, query: { from?: number | undefined; to?: number | undefined }) {
  return (
    (query.from === undefined || at >= query.from) && (query.to === undefined || at < query.to)
  );
}
export function usageMatches(
  row: UsageRecord,
  query: { provider?: string | undefined; model?: string | undefined },
) {
  return (
    (!query.provider || row.provider === query.provider) &&
    (!query.model || row.model === query.model)
  );
}

export function search(archive: Archive, owner: Owner, query: List) {
  const words = lower(query.query ?? '')
    .split(/\s+/u)
    .filter(Boolean);
  const has = (text: string) => {
    const normalized = lower(text);
    return words.every((word) => normalized.includes(word));
  };
  const eligible = archive
    .entries(owner)
    .filter(
      (entry) =>
        inRange(entry.startedAt, query) &&
        (!query.category || Boolean(entry.practice) === (query.category === 'practice')) &&
        (!query.profile || entry.profile === query.profile) &&
        (!(query.model || query.provider) ||
          archive
            .usage(owner)
            .some((row) => row.sessionId === entry.id && usageMatches(row, query))),
    );
  eligible.sort((a, b) =>
    query.sort === 'title'
      ? a.title.localeCompare(b.title)
      : query.sort === 'oldest'
        ? a.startedAt - b.startedAt
        : b.startedAt - a.startedAt,
  );
  const offset = (query.page ?? 0) * 15;
  const rows: ((typeof eligible)[number] & {
    match?: {
      id?: string;
      text: string;
      at: number;
      source?: string;
      view?: 'answers' | 'transcript' | 'summary' | 'meeting';
    };
  })[] = [];
  let hits = 0;
  for (const entry of eligible) {
    let match: (typeof rows)[number]['match'];
    if (query.source || (words.length && !has(entry.title + ' ' + (entry.profile ?? '')))) {
      let session: ArchivedSession;
      try {
        session = archive.read(owner, entry.id);
      } catch {
        continue;
      }
      const answer = session.cards.find(
        (card) =>
          (!query.source || card.source === query.source) && has(card.question + ' ' + card.text),
      );
      const segment = session.transcript.find(
        (item) => (!query.source || item.source === query.source) && has(item.text),
      );
      if (answer)
        match = {
          id: answer.id,
          text: snippet(has(answer.question) ? answer.question : answer.text, words),
          at: answer.createdAt,
          view: 'answers',
          ...(answer.source && { source: answer.source }),
        };
      else if (segment)
        match = {
          id: segment.id,
          text: snippet(segment.text, words),
          at: segment.timestamp,
          source: segment.source,
          view: 'transcript',
        };
      else if (!query.source && session.summary && has(session.summary))
        match = {
          text: snippet(session.summary, words),
          at: session.endedAt ?? session.startedAt,
          view: 'summary',
        };
      else if (!query.source && session.meeting && has(session.meeting.text))
        match = {
          text: snippet(session.meeting.text, words),
          at: session.endedAt ?? session.startedAt,
          view: 'meeting',
        };
      else continue;
    }
    if (hits++ >= offset) rows.push({ ...entry, ...(match && { match }) });
    if (rows.length > 15) break;
  }
  return { rows: rows.slice(0, 15), more: rows.length > 15 };
}

function snippet(text: string, words: string[]) {
  const hit = words.length ? lower(text).indexOf(words[0]!) : 0;
  const offset = Math.max(0, hit - 42);
  return (offset ? '…' : '') + text.slice(offset, offset + 220);
}
export function aggregate(all: UsageRecord[], query: Extract<HistoryCommand, { type: 'usage' }>) {
  const rows = all
    .filter(
      (row) =>
        inRange(row.at, query) &&
        usageMatches(row, query) &&
        (!query.kind || row.kind === query.kind) &&
        (!query.sessionId || row.sessionId === query.sessionId),
    )
    .sort((a, b) => b.at - a.at);
  let clock: Intl.DateTimeFormat;
  try {
    clock = new Intl.DateTimeFormat('en-CA', {
      timeZone: query.zone ?? 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    clock = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  }
  const today = clock.format(Date.now());
  const month = today.slice(0, 7);
  const pricedTotal = (paid: UsageRecord[]) =>
    paid.reduce<number | null>(
      (total, row) => (row.cost === null ? total : (total ?? 0) + row.cost),
      null,
    );
  const dayCost = pricedTotal(all.filter((row) => clock.format(row.at) === today));
  const monthCost = pricedTotal(all.filter((row) => clock.format(row.at).startsWith(month)));
  const groups = new Map<string, { name: string; requests: number; cost: number | null }>();
  for (const row of rows) {
    const name = row.provider + ' / ' + row.model;
    const group = groups.get(name) ?? { name, requests: 0, cost: null };
    group.requests++;
    if (row.cost !== null) group.cost = (group.cost ?? 0) + row.cost;
    groups.set(name, group);
  }
  const buckets = new Map<
    string,
    {
      day: string;
      requests: number;
      completed: number;
      failed: number;
      cancelled: number;
      cost: number | null;
      latency: number;
    }
  >();
  for (const row of rows) {
    const day = clock.format(row.at);
    const bucket = buckets.get(day) ?? {
      day,
      requests: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      cost: null,
      latency: 0,
    };
    bucket.requests++;
    bucket[row.status]++;
    bucket.latency += row.durationMs;
    if (row.cost !== null) bucket.cost = (bucket.cost ?? 0) + row.cost;
    buckets.set(day, bucket);
  }
  const latency = rows.map(({ durationMs }) => durationMs).sort((a, b) => a - b);
  const first = rows.flatMap(({ firstTextMs }) => (firstTextMs === null ? [] : [firstTextMs]));
  const sum = (key: 'input' | 'output' | 'cached' | 'reasoning' | 'cost') => {
    const measured = rows.flatMap((row) => (row[key] === null ? [] : [row[key]]));
    return measured.length ? measured.reduce((a, b) => a + b, 0) : null;
  };
  return {
    total: rows.length,
    completed: rows.filter(({ status }) => status === 'completed').length,
    failed: rows.filter(({ status }) => status === 'failed').length,
    cancelled: rows.filter(({ status }) => status === 'cancelled').length,
    input: sum('input'),
    output: sum('output'),
    cached: sum('cached'),
    reasoning: sum('reasoning'),
    cost: sum('cost'),
    unknownCost: rows.filter(({ cost }) => cost === null).length,
    mean: latency.length ? latency.reduce((a, b) => a + b, 0) / latency.length : null,
    median: latency.length
      ? (latency[Math.floor((latency.length - 1) / 2)]! +
          latency[Math.floor(latency.length / 2)]!) /
        2
      : null,
    p95: latency.length >= 20 ? latency[Math.ceil(latency.length * 0.95) - 1] : null,
    meanContext: rows.some((row) => row.contextMs !== undefined)
      ? rows.reduce((sum, row) => sum + (row.contextMs ?? 0), 0) /
        rows.filter((row) => row.contextMs !== undefined).length
      : null,
    first: first.length ? first.reduce((a, b) => a + b, 0) / first.length : null,
    dayCost,
    monthCost,
    breakdown: [...groups.values()].sort((a, b) => b.requests - a.requests),
    buckets: [...buckets.values()].sort((a, b) => a.day.localeCompare(b.day)),
    rows: rows.slice((query.page ?? 0) * 25, (query.page ?? 0) * 25 + 25),
  };
}

export function exportArchive(
  session: ArchivedSession,
  usage: readonly UsageRecord[],
  query: Extract<HistoryCommand, { type: 'export' }>,
) {
  const cards =
    query.scope === 'session' || query.scope === 'answers'
      ? session.cards
          .filter(({ id }) => !query.selected?.length || query.selected.includes(id))
          .reverse()
      : [];
  const transcript =
    query.scope === 'session' || query.scope === 'transcript' ? session.transcript : [];
  const summary =
    query.scope === 'session' || query.scope === 'summary' ? session.summary : undefined;
  const meeting =
    query.scope === 'session' || query.scope === 'summary' ? session.meeting : undefined;
  const actions =
    query.scope === 'session' || query.scope === 'actions' ? (session.actions ?? []) : [];
  const records =
    query.usage || query.scope === 'usage'
      ? usage.filter(({ sessionId }) => sessionId === session.id)
      : [];
  const includeProviders = query.providers !== false;
  const usageRows = records.map((row) => ({
    kind: row.kind,
    ...(query.timestamps && { at: new Date(row.at).toISOString() }),
    ...(includeProviders && {
      provider: row.provider,
      model: row.model,
      ...(row.price && { price: row.price }),
    }),
    status: row.status,
    ...(row.error && { error: row.error }),
    input: row.input,
    output: row.output,
    cached: row.cached,
    reasoning: row.reasoning,
    ...(row.images && { images: row.images }),
    ...(row.audioSeconds && { audioSeconds: row.audioSeconds }),
    durationMs: row.durationMs,
    ...(row.contextMs !== undefined && { contextMs: row.contextMs }),
    firstTextMs: row.firstTextMs,
    cost: row.cost,
  }));
  const rows = [
    ...cards.map((card) => ({
      kind: session.practice ? 'practice response' : 'answer',
      ...(query.timestamps && { at: new Date(card.createdAt).toISOString() }),
      ...(query.labels && card.source && { source: card.source }),
      question: card.question,
      text: card.text,
      ...(query.sources && card.knowledgeSources && { sources: card.knowledgeSources }),
    })),
    ...transcript.map((part) => ({
      kind: 'transcript',
      ...(query.timestamps && { at: new Date(part.timestamp).toISOString() }),
      ...(query.labels && { source: part.source, speaker: part.speaker }),
      text: part.text,
    })),
    ...(summary
      ? [{ kind: session.practice ? 'AI practice feedback' : 'AI summary', text: summary }]
      : []),
    ...(meeting
      ? [
          {
            kind: 'AI meeting summary',
            text: [
              meeting.text,
              ...(query.sources
                ? meeting.evidence.map(
                    ({ id, excerpt }) =>
                      (query.timestamps
                        ? new Date(
                            session.transcript.find((part) => part.id === id)?.timestamp ??
                              session.startedAt,
                          ).toISOString() + ' · '
                        : '') + excerpt,
                  )
                : []),
            ].join('\n\n'),
          },
        ]
      : []),
    ...actions.map((item) => ({
      kind: 'action item',
      text: [
        item.task,
        item.assignee ?? 'Unassigned',
        item.due ?? 'No due date specified',
        item.priority ?? 'Priority not specified',
        item.completed ? 'Complete' : 'Open',
        ...(query.labels ? [item.origin] : []),
        ...(query.sources && item.citation ? [item.citation.excerpt] : []),
      ].join(' · '),
    })),
  ];
  const filename = `shadow-mind-${session.id.slice(0, 8)}-${query.scope}.${query.format}`;
  if (query.format === 'json')
    return {
      filename,
      content: JSON.stringify(
        {
          title: session.title,
          status: session.status,
          rows,
          ...(usageRows.length && { usage: usageRows }),
        },
        null,
        2,
      ),
    };
  if (query.format === 'csv') {
    const escape = (cell: unknown) => {
      const raw =
        cell === undefined || cell === null
          ? ''
          : typeof cell === 'object'
            ? JSON.stringify(cell)
            : String(cell);
      return (
        '"' + (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(raw) ? "'" : '') + raw.replace(/"/g, '""') + '"'
      );
    };
    const columns = [
      'kind',
      'at',
      'source',
      'speaker',
      'question',
      'text',
      'sources',
      'provider',
      'model',
      'status',
      'input',
      'output',
      'cached',
      'reasoning',
      'images',
      'audioSeconds',
      'durationMs',
      'contextMs',
      'cost',
    ];
    const output: object[] = [...rows, ...usageRows];
    return {
      filename,
      content: [
        columns.join(','),
        ...output.map((row) =>
          columns.map((key) => escape((row as Record<string, unknown>)[key])).join(','),
        ),
      ].join('\r\n'),
    };
  }
  const markdown = query.format === 'md';
  const sections = rows.map((row) =>
    [
      (markdown ? '## ' : '') + ('question' in row ? row.question : row.kind),
      ...('at' in row && row.at ? [row.at] : []),
      ...('source' in row && row.source
        ? [[row.source, 'speaker' in row ? row.speaker : ''].filter(Boolean).join(' · ')]
        : []),
      row.text,
      ...('sources' in row && row.sources
        ? row.sources.map(
            ({ id, name, section, excerpt }) => `[${id}] ${name} · ${section}\n${excerpt}`,
          )
        : []),
    ].join('\n\n'),
  );
  if (records.length)
    sections.push(
      'Usage\n' +
        usageRows
          .map((row) =>
            [
              'at' in row ? row.at : '',
              row.kind,
              row.provider && row.model ? `${row.provider}/${row.model}` : '',
              row.status,
              `${Math.round(row.durationMs)} ms`,
              row.cost === null ? 'unknown cost' : `USD ${row.cost.toFixed(6)}`,
            ]
              .filter(Boolean)
              .join(' · '),
          )
          .join('\n'),
    );
  return {
    filename,
    content: [(markdown ? '# ' : '') + session.title, ...sections].join('\n\n') + '\n',
  };
}
