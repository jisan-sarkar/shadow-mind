import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AnswerSources, AnswerVoice, WorkspaceIcon } from '@shadow-mind/ui';
import {
  conversationSourceLabels,
  defaultHistorySettings,
  liveSourceLabels,
  usageKinds,
} from '@shadow-mind/shared';
import type {
  ArchivedSession,
  HistoryCommand,
  HistorySettings,
  UsageRecord,
} from '@shadow-mind/shared';
import { historyRequest } from '../lib/history';
import AnswerContent from '../components/AnswerContent';
import MeetingReview from '../components/MeetingReview';
import { useSession } from '../session/useSession';

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const dollars = new Intl.NumberFormat(undefined, {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 6,
});
const number = new Intl.NumberFormat();
const money = (value: number | null) => (value === null ? 'Unknown' : dollars.format(value));
const count = (value: number | null) => (value === null ? 'Unknown' : number.format(value));
const ms = (value: number | null) =>
  value == null ? 'Unavailable' : `${number.format(Math.round(value))} ms`;
const dateBoundary = (value: string, end = false) => {
  if (!value) return undefined;
  const [y, m, d] = value.split('-').map(Number);
  const timestamp = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + Number(end)).getTime();
  return Number.isFinite(timestamp) ? timestamp : undefined;
};
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The request failed.';
type SummaryRow = Omit<ArchivedSession, 'cards' | 'transcript' | 'summary'> & {
  answers: number;
  transcripts: number;
  match?: { id?: string; text: string; at: number; source?: string; view?: string };
};
type Analytics = {
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  sessions: number;
  input: number | null;
  output: number | null;
  cached: number | null;
  reasoning: number | null;
  cost: number | null;
  unknownCost: number;
  mean: number | null;
  meanContext: number | null;
  median: number | null;
  p95: number | null;
  first: number | null;
  dayCost: number | null;
  monthCost: number | null;
  buckets: {
    day: string;
    requests: number;
    completed: number;
    failed: number;
    cancelled: number;
    cost: number | null;
    latency: number;
  }[];
  breakdown: { name: string; requests: number; cost: number | null }[];
  rows: UsageRecord[];
};

function useRequest<Result>(command: HistoryCommand, version = 0) {
  const [value, setValue] = useState<Result>();
  const [error, setError] = useState('');
  const signature = JSON.stringify(command);
  useEffect(() => {
    setError('');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void historyRequest<Result>(JSON.parse(signature) as HistoryCommand, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setValue(result);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) {
            setValue(undefined);
            setError(errorText(cause));
          }
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [signature, version]);
  return { value, error };
}
function Highlight({ text, query }: { text: string; query: string }) {
  const position = text.toLocaleLowerCase().indexOf(query.trim().toLocaleLowerCase());
  if (!query.trim() || position < 0) return <>{text}</>;
  const end = position + query.trim().length;
  return (
    <>
      {text.slice(0, position)}
      <mark>{text.slice(position, end)}</mark>
      {text.slice(end)}
    </>
  );
}
function Header({ title }: { title: string }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  const fromMenu = title === 'Session history' && state?.returnMenu === 'more' && state?.returnTo === '/live';
  if (fromMenu) return (
    <header className="sm-web-settings-header">
      <button className="icon" type="button" aria-label="Back" onClick={() => navigate('/live', { replace: true, state: { reopenMenu: 'more' } })}><WorkspaceIcon name="back" /></button>
      <h1>{title}</h1>
      <button className="icon" type="button" aria-label="Return to workspace" onClick={() => navigate('/live', { replace: true })}><WorkspaceIcon name="close" /></button>
    </header>
  );
  return (
    <header className="history-header">
      <h1>{title}</h1>
      <nav aria-label="Companion">
        <Link to="/live">Current session</Link>
        <Link to="/practice">Practice</Link>
        <Link to="/settings?section=data">Data settings</Link>
      </nav>
    </header>
  );
}
function Pager({
  page,
  change,
  more,
}: {
  page: number;
  change: (page: number) => void;
  more: boolean;
}) {
  return (
    <div className="history-actions">
      <button disabled={!page} onClick={() => change(page - 1)}>
        Previous
      </button>
      <span>Page {page + 1}</span>
      <button disabled={!more} onClick={() => change(page + 1)}>
        Next
      </button>
    </div>
  );
}
function Dates({
  from,
  setFrom,
  to,
  setTo,
}: {
  from: string;
  setFrom: (value: string) => void;
  to: string;
  setTo: (value: string) => void;
}) {
  return (
    <>
      <label>
        From
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
      </label>
      <label>
        Through
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
      </label>
    </>
  );
}
const filters = (from: string, to: string) => ({
  from: dateBoundary(from),
  to: dateBoundary(to, true),
});

export function HistoryPage() {
  const [params, setParams] = useSearchParams();
  const category = params.get('category');
  const [query, setQuery] = useState(''),
    [from, setFrom] = useState(''),
    [to, setTo] = useState('');
  const [profile, setProfile] = useState(''),
    [source, setSource] = useState(''),
    [model, setModel] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'title'>('newest');
  const [page, setPage] = useState(0),
    [version, refresh] = useState(0),
    [picked, select] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const { value, error } = useRequest<{ rows: SummaryRow[]; more: boolean }>(
    {
      type: 'list',
      query,
      page,
      sort,
      ...(category === 'practice' || category === 'session' ? { category } : {}),
      ...filters(from, to),
      ...(profile && { profile }),
      ...(source && { source }),
      ...(model && { model }),
    },
    version,
  );
  async function remove() {
    if (!window.confirm(`Delete ${picked.length} selected session(s) from local history?`)) return;
    try {
      await historyRequest({ type: 'delete', ids: picked });
      select([]);
      refresh(version + 1);
      setNotice('Sessions deleted.');
    } catch (cause) {
      setNotice(errorText(cause));
    }
  }
  return (
    <main id="main-content" className="history-shell" tabIndex={-1}>
      <Header title="Session history" />
      <div className="history-search">
        <label>
          Search sessions
          <input
            placeholder="Search titles and retained content"
            type="search"
            maxLength={160}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
      </div>
      <div className="section-tabs" role="group" aria-label="Session type">
        {(
          [
            ['', 'All'],
            ['session', 'Assistant'],
            ['practice', 'Practice rounds'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={(category ?? '') === key}
            onClick={() => {
              setPage(0);
              select([]);
              setParams(key ? { category: key } : {});
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <details className="history-panel history-filter-details">
        <summary>Filters and sorting</summary>
        <div className="history-filters">
          <Dates
            from={from}
            setFrom={(value) => {
              setFrom(value);
              setPage(0);
            }}
            to={to}
            setTo={(value) => {
              setTo(value);
              setPage(0);
            }}
          />
          <label>
            Context profile
            <input
              value={profile}
              maxLength={80}
              onChange={(e) => {
                setProfile(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <label>
            Model
            <input
              value={model}
              maxLength={128}
              onChange={(e) => {
                setModel(e.target.value);
                setPage(0);
              }}
            />
          </label>
          <label>
            Source
            <select
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPage(0);
              }}
            >
              <option value="">All sources</option>
              {Object.entries({ ...liveSourceLabels, ...conversationSourceLabels }).map(
                ([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ),
              )}
            </select>
          </label>
          <label>
            Sort
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as typeof sort);
                setPage(0);
              }}
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="title">Title</option>
            </select>
          </label>
        </div>
      </details>
      {error && <p role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading history…</p>}
      {value?.rows.length === 0 && (
        <p>
          No matching sessions. Retained sessions appear here after you enable history in Data
          settings.
        </p>
      )}
      <p role="status">{notice}</p>
      {!!value?.rows.length && (
        <>
          <button type="button" disabled={!picked.length} onClick={() => void remove()}>
            Delete selected
          </button>
          <ul className="history-list">
            {value.rows.map((row) => (
              <li key={row.id} className="history-panel">
                <div className="history-actions">
                  <input
                    type="checkbox"
                    aria-label={`Select ${row.title}`}
                    checked={picked.includes(row.id)}
                    onChange={(e) =>
                      select(
                        e.target.checked
                          ? [...picked, row.id].slice(0, 40)
                          : picked.filter((id) => id !== row.id),
                      )
                    }
                  />
                  <Link
                    to={`/history/${row.id}${row.match?.view ? `?view=${row.match.view}` : ''}${row.match?.id ? `#item-${row.match.id}` : ''}`}
                  >
                    {row.title}
                  </Link>
                </div>
                <small>
                  {date.format(row.startedAt)} · {row.status} · {row.answers} answers
                  {row.profile ? ` · ${row.profile}` : ''}
                </small>
                {row.match && (
                  <p dir="auto">
                    <Highlight text={row.match.text} query={query} />{' '}
                    <small>
                      {date.format(row.match.at)}
                      {row.match.source
                        ? ` · ${liveSourceLabels[row.match.source as keyof typeof liveSourceLabels] ?? conversationSourceLabels[row.match.source as keyof typeof conversationSourceLabels] ?? row.match.source}`
                        : ''}
                    </small>
                  </p>
                )}
              </li>
            ))}
          </ul>
          <Pager page={page} change={setPage} more={value.more} />
        </>
      )}
    </main>
  );
}

export function HistoryDetail() {
  const { id = '' } = useParams();
  const { capture, controls, phase } = useSession();
  const audioBlocked =
    phase === 'reconnecting' ||
    controls?.audio === 'active' ||
    controls?.audio === 'authorization' ||
    (capture === 'active' && !controls);
  const [params, setParams] = useSearchParams();
  const location = useLocation(),
    move = useNavigate();
  const [version, refresh] = useState(0),
    [query, searchText] = useState(''),
    [selected, select] = useState<string[]>([]);
  const [shown, show] = useState(25);
  const [title, setTitle] = useState<string>(),
    [notice, setNotice] = useState(''),
    [working, setWorking] = useState(false);
  const [format, setFormat] = useState<'md' | 'txt' | 'json' | 'csv'>('md');
  const [scope, setScope] = useState<
    'session' | 'answers' | 'transcript' | 'summary' | 'usage' | 'actions'
  >('session');
  const [options, setOptions] = useState({
    timestamps: true,
    labels: true,
    sources: true,
    usage: false,
    providers: true,
  });
  const { value, error } = useRequest<ArchivedSession>({ type: 'detail', id }, version);
  const view = params.get('view') ?? 'answers';
  const matching = (text: string) =>
    text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const answers = [...(value?.cards ?? [])]
    .reverse()
    .filter((card) => matching(card.question + ' ' + card.text));
  const transcript = (value?.transcript ?? []).filter((part) => matching(part.text));
  const anchor = location.hash.slice(6);
  const target = location.hash.startsWith('#item-')
    ? (view === 'transcript' ? transcript : answers).findIndex(({ id }) => id === anchor)
    : -1;
  const visible = Math.max(shown, target + 1);
  useEffect(() => {
    if (!value || !location.hash) return;
    const node = document.getElementById(location.hash.slice(1));
    if (node) {
      node.scrollIntoView({ block: 'center' });
      node.focus({ preventScroll: true });
    }
  }, [value, location.hash, visible]);
  async function action(command: HistoryCommand) {
    setWorking(true);
    setNotice('');
    try {
      await historyRequest(command);
      if (command.type === 'delete') move('/history');
      else {
        refresh(version + 1);
        setNotice(command.type === 'summary' ? 'Summary saved.' : 'Title saved.');
      }
    } catch (cause) {
      setNotice(errorText(cause));
    } finally {
      setWorking(false);
    }
  }
  async function download() {
    try {
      const data = await historyRequest<{ filename: string; content: string }>({
        type: 'export',
        id,
        format,
        scope,
        selected,
        ...options,
      });
      const url = URL.createObjectURL(
        new Blob([data.content], { type: 'text/plain;charset=utf-8' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = data.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setNotice(errorText(cause));
    }
  }
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => setNotice('Copied.'),
      () => setNotice('Clipboard access was unavailable.'),
    );
  return (
    <main id="main-content" tabIndex={-1} className="history-shell">
      <Header title={value?.title ?? 'Session detail'} />
      {error && <p role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading session…</p>}
      {value && (
        <>
          <p>
            {date.format(value.startedAt)} · {value.status} ·{' '}
            {Math.round(value.durationMs / 60_000)} min capture · {value.mode}
            {value.profile ? ` · ${value.profile}` : ''}
          </p>
          <form
            className="history-actions"
            onSubmit={(event) => {
              event.preventDefault();
              if (title?.trim()) void action({ type: 'rename', id, title });
            }}
          >
            <label>
              Session title
              <input
                value={title ?? value.title}
                maxLength={140}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <button disabled={working || !title?.trim()}>Save title</button>
            <button
              type="button"
              disabled={working}
              onClick={() => {
                if (window.confirm('Delete this session and its retained content?'))
                  void action({ type: 'delete', ids: [id] });
              }}
            >
              Delete session
            </button>
            <Link to={`/usage?session=${id}`}>Session usage</Link>
          </form>
          <details className="history-panel">
            <summary>Export</summary>
            <div className="history-filters">
              <label>
                Format
                <select value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
                  {['md', 'txt', 'json', 'csv'].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Content
                <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                  {(value.practice
                    ? ['session', 'answers', 'summary', 'usage']
                    : ['session', 'answers', 'transcript', 'summary', 'usage', 'actions']
                  ).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              {Object.entries(options).map(([name, on]) => (
                <label className="history-check" key={name}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) => setOptions({ ...options, [name]: e.target.checked })}
                  />
                  {name}
                </label>
              ))}
              <button type="button" onClick={() => void download()}>
                Download
                {selected.length && (scope === 'answers' || scope === 'session')
                  ? ` · ${selected.length} selected answers`
                  : ''}
              </button>
            </div>
          </details>
          <div className="history-actions" role="group" aria-label="Session content">
            {(value.practice
              ? ['answers', 'summary']
              : ['answers', 'transcript', 'summary', 'meeting']
            ).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={view === tab}
                onClick={() => setParams({ view: tab })}
              >
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>
          {view !== 'meeting' && (
            <label>
              Search this session
              <input
                type="search"
                value={query}
                onChange={(e) => {
                  searchText(e.target.value);
                  show(25);
                }}
              />
            </label>
          )}
          {view === 'answers' && (
            <>
              {!answers.length && <p>No matching answers.</p>}
              <ol className="history-list">
                {answers.slice(0, visible).map((card) => (
                  <li id={`item-${card.id}`} tabIndex={-1} key={card.id} className="history-panel">
                    <label className="history-check">
                      <input
                        type="checkbox"
                        checked={selected.includes(card.id)}
                        onChange={(e) =>
                          select(
                            e.target.checked
                              ? [...selected, card.id]
                              : selected.filter((id) => id !== card.id),
                          )
                        }
                      />
                      Select for export
                    </label>
                    <h2 dir="auto">{card.question}</h2>
                    <small>
                      {date.format(card.createdAt)}
                      {card.source ? ` · ${liveSourceLabels[card.source]}` : ''} · {card.status}
                      {card.parentId ? ' · Answer variant' : ''}
                    </small>
                    {value.practice && <strong>Your response</strong>}
                    <AnswerContent text={card.text || (value.practice ? 'Skipped' : '')} />
                    <AnswerSources
                      profile={card.knowledgeProfile}
                      sources={card.knowledgeSources}
                      changed={card.knowledgeContextChanged}
                    />
                    {!value.practice && card.status === 'completed' && (
                      <AnswerVoice text={card.text} audioBlocked={audioBlocked} />
                    )}
                    <div className="history-actions">
                      {!!card.text && (
                        <button onClick={() => copy(card.text)}>
                          {value.practice ? 'Copy response' : 'Copy answer'}
                        </button>
                      )}
                      {!value.practice && (
                        <button
                          onClick={() => {
                            const text = (card.question + '\n\n' + card.text).slice(0, 3200);
                            sessionStorage.setItem('shadow-mind-history-follow-up', text);
                            move('/live');
                          }}
                        >
                          Use in Ask AI
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              {answers.length > visible && (
                <button onClick={() => show(visible + 25)}>Show more answers</button>
              )}
            </>
          )}
          {view === 'transcript' && (
            <>
              {!transcript.length && <p>No matching or retained transcript.</p>}
              <ol className="history-list">
                {transcript.slice(0, visible).map((part) => (
                  <li key={part.id} id={`item-${part.id}`} tabIndex={-1} className="history-panel">
                    <small>
                      {date.format(part.timestamp)} ·{' '}
                      {part.speaker === 'you' ? 'You' : 'Unknown speaker'} ·{' '}
                      {conversationSourceLabels[part.source]}
                    </small>
                    <p dir="auto">{part.text}</p>
                  </li>
                ))}
              </ol>
              {transcript.length > visible && (
                <button onClick={() => show(visible + 25)}>Show more transcript entries</button>
              )}
            </>
          )}
          {view === 'summary' && (
            <section className="history-panel">
              <h2>{value.practice ? 'AI practice feedback' : 'AI-generated summary'}</h2>
              {value.summary && matching(value.summary) && <AnswerContent text={value.summary} />}
              <div className="history-actions">
                {!value.practice && (
                  <button
                    disabled={working}
                    onClick={() =>
                      void action({ type: 'summary', id, regenerate: !!value.summary })
                    }
                  >
                    {working
                      ? 'Generating…'
                      : value.summary
                        ? 'Regenerate Summary'
                        : 'Generate Summary'}
                  </button>
                )}
                {value.summary && (
                  <button onClick={() => copy(value.summary!)}>Copy summary</button>
                )}
              </div>
            </section>
          )}
          {view === 'meeting' && !value.practice && (
            <MeetingReview
              key={id}
              session={value}
              refresh={() => refresh((current) => current + 1)}
            />
          )}
          <p role="status">{notice}</p>
        </>
      )}
    </main>
  );
}

export function UsagePage() {
  const [params] = useSearchParams();
  if (params.get('view') === 'settings') {
    return (
      <main id="main-content" tabIndex={-1} className="history-shell">
        <Header title="Usage settings" />
        <Link to="/usage">Back to usage</Link>
        <HistorySettingsPage usage />
      </main>
    );
  }
  return <UsageAnalytics />;
}

function UsageAnalytics() {
  const [params] = useSearchParams();
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [provider, setProvider] = useState(''),
    [model, setModel] = useState(''),
    [kind, setKind] = useState('');
  const [range, setRange] = useState('all'),
    [page, setPage] = useState(0);
  const sessionId = params.get('session') || undefined;
  const dates = useMemo(() => {
    if (range === 'custom') return filters(from, to);
    if (range === 'all') return {};
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (Number(range) - 1));
    return { from: start.getTime() };
  }, [range, from, to]);
  const { value, error } = useRequest<Analytics>({
    type: 'usage',
    page,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    ...dates,
    sessionId,
    ...(provider && { provider }),
    ...(model && { model }),
    ...(kind && { kind: kind as UsageRecord['kind'] }),
  });
  const config = useRequest<HistorySettings>({ type: 'settings' });
  const warning = config.value;
  const max = Math.max(1, ...(value?.buckets.map((row) => row.requests) ?? []));
  return (
    <main id="main-content" tabIndex={-1} className="history-shell">
      <Header title="Usage and analytics" />
      <Link to="/usage?view=settings">Usage settings</Link>
      <div className="history-panel history-filters">
        <label>
          Range
          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">All retained</option>
            <option value="1">Today</option>
            <option value="7">Last seven days</option>
            <option value="30">Last thirty days</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        {range === 'custom' && (
          <Dates
            from={from}
            to={to}
            setFrom={(v) => {
              setFrom(v);
              setPage(0);
            }}
            setTo={(v) => {
              setTo(v);
              setPage(0);
            }}
          />
        )}
        <label>
          Provider
          <input
            maxLength={40}
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          Model
          <input
            maxLength={128}
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <label>
          Request type
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(0);
            }}
          >
            <option value="">All types</option>
            {usageKinds.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
        {sessionId && <Link to="/usage">Clear session filter</Link>}
      </div>
      {error && <p role="alert">{error}</p>}
      {!value && !error && <p role="status">Loading usage…</p>}
      {value && value.total === 0 && (
        <p>
          No matching usage records. Enable usage retention in Data settings to collect request
          metrics.
        </p>
      )}
      {value && !!value.total && (
        <>
          <div className="history-metrics">
            {[
              ['Requests', number.format(value.total)],
              ['Estimated cost', money(value.cost)],
              ['Input tokens', count(value.input)],
              ['Output tokens', count(value.output)],
              ['Mean response', ms(value.mean)],
              ['Failed requests', number.format(value.failed)],
            ].map(([label, value]) => (
              <div className="history-panel" key={label}>
                <small>{label}</small>
                <strong>{value}</strong>
              </div>
            ))}
          </div>
          <p>
            {value.completed} completed · {value.failed} failed · {value.cancelled} cancelled ·{' '}
            {value.unknownCost} with unknown cost. Token counts come from provider metadata.
          </p>
          {!!warning?.dailyWarning &&
            value.dayCost !== null &&
            value.dayCost >= warning.dailyWarning && (
              <p role="status">The estimated daily cost warning has been reached.</p>
            )}
          {!!warning?.monthlyWarning &&
            value.monthCost !== null &&
            value.monthCost >= warning.monthlyWarning && (
              <p role="status">The estimated monthly cost warning has been reached.</p>
            )}
          <p>
            Priced usage today {money(value.dayCost)} · This month {money(value.monthCost)}
          </p>
          <section className="history-panel">
            <h2>Requests by day</h2>
            <ul className="history-list">
              {value.buckets.map((row) => (
                <li key={row.day}>
                  <label>
                    {row.day} · {row.requests} requests · {row.failed} failed · {money(row.cost)} ·{' '}
                    {ms(row.latency / row.requests)} mean
                    <meter
                      min={0}
                      max={max}
                      value={row.requests}
                      aria-label={`${row.day}, ${row.requests} requests`}
                    />
                  </label>
                </li>
              ))}
            </ul>
          </section>
          <details className="history-panel">
            <summary>Provider totals and timing details</summary>
            <dl className="usage-details">
              <div>
                <dt>Cached input</dt>
                <dd>{count(value.cached)}</dd>
              </div>
              <div>
                <dt>Reasoning tokens</dt>
                <dd>{count(value.reasoning)}</dd>
              </div>
              <div>
                <dt>Median response</dt>
                <dd>{ms(value.median)}</dd>
              </div>
              <div>
                <dt>P95 response</dt>
                <dd>{ms(value.p95)}</dd>
              </div>
              <div>
                <dt>Mean first text</dt>
                <dd>{ms(value.first)}</dd>
              </div>
              <div>
                <dt>Context assembly</dt>
                <dd>{ms(value.meanContext)}</dd>
              </div>
              <div>
                <dt>Success rate</dt>
                <dd>{Math.round((value.completed / value.total) * 100)}%</dd>
              </div>
              <div>
                <dt>Retained sessions</dt>
                <dd>{number.format(value.sessions)}</dd>
              </div>
            </dl>
            <ul>
              {value.breakdown.map((item) => (
                <li key={item.name}>
                  {item.name} · {item.requests} requests · {money(item.cost)}
                </li>
              ))}
            </ul>
          </details>
          <section className="history-panel">
            <h2>Recent requests</h2>
            <div className="history-table">
              <table>
                <thead>
                  <tr>
                    {[
                      'Time',
                      'Type',
                      'Provider and model',
                      'Status',
                      'Input / output',
                      'Estimated cost',
                      'Duration',
                    ].map((v) => (
                      <th key={v}>{v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {value.rows.map((row) => (
                    <tr key={row.id}>
                      <td>{date.format(row.at)}</td>
                      <td>{row.kind}</td>
                      <td>
                        {row.provider} / {row.model}
                      </td>
                      <td>
                        {row.status}
                        {row.error ? ` · ${row.error}` : ''}
                      </td>
                      <td>
                        {count(row.input)} / {count(row.output)}
                      </td>
                      <td>{money(row.cost)}</td>
                      <td>{ms(row.durationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} change={setPage} more={(page + 1) * 25 < value.total} />
          </section>
        </>
      )}
    </main>
  );
}

export function HistorySettingsPage({ usage = false }: { usage?: boolean }) {
  const { value, error } = useRequest<HistorySettings>({ type: 'settings' });
  const [draft, setDraft] = useState<Partial<HistorySettings>>({}),
    [saved, setSaved] = useState<HistorySettings>(),
    [notice, setNotice] = useState(''),
    [pending, setPending] = useState(false);
  const settings = { ...(saved ?? value ?? defaultHistorySettings), ...draft };
  const update = <K extends keyof HistorySettings>(key: K, value: HistorySettings[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));
  const save = async () => {
    const previous = saved ?? value;
    const duration = (days: number) => (days === -1 ? Infinity : days);
    if (
      previous &&
      (duration(settings.historyDays) < duration(previous.historyDays) ||
        duration(settings.usageDays) < duration(previous.usageDays)) &&
      !window.confirm('Shorter retention can delete existing records. Continue?')
    )
      return;
    setPending(true);
    try {
      const updated = await historyRequest<HistorySettings>({
        type: 'update-settings',
        value: draft,
      });
      setSaved(updated);
      setDraft({});
      setNotice('Settings saved.');
    } catch (cause) {
      setNotice(errorText(cause));
    } finally {
      setPending(false);
    }
  };
  const clear = async (scope: 'sessions' | 'transcripts' | 'usage') => {
    if (!window.confirm(`Delete all retained ${scope}?`)) return;
    setPending(true);
    try {
      await historyRequest({ type: 'clear', scope });
      if (scope === 'transcripts') update('transcripts', false);
      setNotice('Retained data cleared.');
    } catch (cause) {
      setNotice(errorText(cause));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="data-settings-panels">
      {error && <p role="alert">{error}</p>}
      {value && (
        <fieldset
          className="history-settings-fields"
          disabled={pending}
          aria-label={usage ? 'Usage preferences' : 'Data preferences'}
        >
          {!usage && (
            <section className="history-panel">
              <h2>Retention</h2>
              <p>
                Choose what to retain for sessions created from the extension. Exports contain text
                and metadata.
              </p>
              <p>
                The backend sends authorized inputs to the configured AI provider during requests.
                Raw capture media stays outside the session archive.
              </p>
              <Link to="/history">Review and export retained sessions</Link>
              <div className="history-filters">
                {(['historyDays', 'usageDays'] as const).map((key) => (
                  <label key={key}>
                    {key === 'historyDays' ? 'Session history' : 'Usage records'}
                    <select
                      value={settings[key]}
                      onChange={(e) =>
                        update(key, Number(e.target.value) as HistorySettings[typeof key])
                      }
                    >
                      <option value={0}>Off</option>
                      <option value={7}>7 days</option>
                      <option value={30}>30 days</option>
                      <option value={90}>90 days</option>
                      <option value={-1}>Until deleted</option>
                    </select>
                  </label>
                ))}
                <label className="history-check">
                  <input
                    type="checkbox"
                    checked={settings.transcripts}
                    onChange={(e) => update('transcripts', e.target.checked)}
                  />
                  Retain finalized transcripts
                </label>
              </div>
              <div className="history-actions">
                <button onClick={() => void clear('sessions')}>Clear history</button>
                <button onClick={() => void clear('transcripts')}>Clear transcripts</button>
                <button onClick={() => void clear('usage')}>Clear usage</button>
              </div>
            </section>
          )}
          {usage && (
            <>
              <details className="history-panel">
                <summary>Usage limits and model routing</summary>
                <p>
                  Set zero for an unrestricted limit. The daily request limit resets at UTC
                  midnight. Routing uses operator-configured text alternatives.
                </p>
                <div className="history-filters">
                  {(
                    [
                      ['sessionLimit', 'Requests per session'],
                      ['dailyLimit', 'Requests per day'],
                      ['dailyWarning', 'Daily cost warning (USD)'],
                      ['monthlyWarning', 'Monthly cost warning (USD)'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key}>
                      {label}
                      <input
                        type="number"
                        min={0}
                        step={key.endsWith('Warning') ? '0.01' : '1'}
                        value={settings[key]}
                        onChange={(e) => update(key, Number(e.target.value))}
                      />
                    </label>
                  ))}
                  <label>
                    Routing
                    <select
                      value={settings.routing}
                      onChange={(e) =>
                        update('routing', e.target.value as HistorySettings['routing'])
                      }
                    >
                      <option value="fixed">Fixed model</option>
                      <option value="balanced">Balanced</option>
                      <option value="speed">Prioritize speed</option>
                      <option value="quality">Prefer primary model</option>
                      <option value="cost">Prefer lower-cost model</option>
                    </select>
                  </label>
                </div>
              </details>
              <details className="history-panel">
                <summary>Model pricing</summary>
                <p>
                  Optional user-configured USD prices. Token prices are per million tokens.
                  Historical estimates retain their pricing snapshot.
                </p>
                {settings.prices.map((price, index) => (
                  <fieldset className="history-filters" key={index}>
                    <legend>Model {index + 1}</legend>
                    {(
                      [
                        'provider',
                        'model',
                        'effective',
                        'input',
                        'output',
                        'cached',
                        'audioMinute',
                        'image',
                      ] as const
                    ).map((key) => (
                      <label key={key}>
                        {
                          {
                            provider: 'Provider ID',
                            model: 'Model ID',
                            effective: 'Effective date',
                            input: 'Input',
                            output: 'Output',
                            cached: 'Cached input',
                            audioMinute: 'Per audio minute',
                            image: 'Per image',
                          }[key]
                        }
                        <input
                          type={
                            key === 'effective'
                              ? 'date'
                              : key === 'provider' || key === 'model'
                                ? 'text'
                                : 'number'
                          }
                          step="any"
                          min="0"
                          value={price[key] ?? ''}
                          onChange={(e) => {
                            const raw = e.target.value;
                            const v = ['provider', 'model', 'effective'].includes(key)
                              ? raw
                              : raw === ''
                                ? undefined
                                : Number(raw);
                            update(
                              'prices',
                              settings.prices.map((item, i) =>
                                i === index ? { ...item, [key]: v } : item,
                              ),
                            );
                          }}
                        />
                      </label>
                    ))}
                    <button
                      onClick={() =>
                        update(
                          'prices',
                          settings.prices.filter((_item, i) => i !== index),
                        )
                      }
                    >
                      Remove price
                    </button>
                  </fieldset>
                ))}
                <button
                  disabled={settings.prices.length >= 20}
                  onClick={() =>
                    update('prices', [
                      ...settings.prices,
                      {
                        provider: '',
                        model: '',
                        effective: new Date().toISOString().slice(0, 10),
                        input: 0,
                        output: 0,
                      },
                    ])
                  }
                >
                  Add model price
                </button>
              </details>
            </>
          )}
          <button disabled={pending || !Object.keys(draft).length} onClick={() => void save()}>
            Save settings
          </button>
        </fieldset>
      )}
      <p role="status">{notice}</p>
    </div>
  );
}
