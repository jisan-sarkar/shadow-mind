import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { coachingRubrics, coachingRubricVersion, practiceTracks } from '@shadow-mind/shared';
import { clearProgress, deleteProgress, readProgress } from '../lib/practice-progress';
import type { ProgressAttempt } from '@shadow-mind/shared';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const sources = { self: 'Self-scored', ai: 'AI-scored' };

export default function PracticeProgressPage() {
  const [attempts, setAttempts] = useState<ProgressAttempt[]>([]);
  const [selection, setSelection] = useState('');
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    title.current?.focus();
    void readProgress()
      .then(
        (data) => {
          if (active) setAttempts(data);
        },
        () => {
          if (active) setNotice('Progress storage is unavailable in this browser.');
        },
      )
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const keyFor = (attempt: ProgressAttempt) =>
    [attempt.track, attempt.source, attempt.rubricVersion].join('/');
  const groups = new Map(attempts.map((attempt) => [keyFor(attempt), attempt]));
  const selected = groups.get(selection) ?? groups.values().next().value;
  const comparable = selected ? attempts.filter((item) => keyFor(item) === keyFor(selected)) : [];
  const [latest, previous] = comparable;
  const completedRetries = comparable.filter((attempt) => attempt.retryScore !== null).length;
  const dimensions =
    latest && latest.rubricVersion === coachingRubricVersion
      ? coachingRubrics[latest.track].map(({ label }) => label)
      : ['Dimension 1', 'Dimension 2', 'Dimension 3'];

  async function remove(action: () => Promise<ProgressAttempt[]>, success: string) {
    setBusy(true);
    setNotice('');
    try {
      setAttempts(await action());
      setNotice(success);
    } catch {
      setNotice('The change could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell" id="main-content" tabIndex={-1}>
      <section className="panel" aria-labelledby="progress-title">
        <h1 id="progress-title" ref={title} tabIndex={-1}>
          Practice progress
        </h1>
        <div className="actions">
          <Link to="/practice/coach">Coached interview</Link>
          <Link to="/practice">Quick practice</Link>
        </div>
        <p className="muted">
          Saved scores stay in this browser for up to 90 days. This profile can keep up to 100
          attempts.
        </p>
        <p aria-live="polite" className={notice ? 'banner' : 'sr-only'}>
          {notice}
        </p>
        {latest ? (
          <>
            <label className="form-stack">
              Compare attempts
              <select value={keyFor(latest)} onChange={(event) => setSelection(event.target.value)}>
                {[...groups].map(([key, attempt]) => (
                  <option key={key} value={key}>
                    {practiceTracks[attempt.track].label} · {sources[attempt.source]} · Rubric{' '}
                    {attempt.rubricVersion}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {comparable.length} saved {comparable.length === 1 ? 'attempt' : 'attempts'} ·{' '}
              {completedRetries} completed {completedRetries === 1 ? 'retry' : 'retries'}
            </p>
            <section aria-labelledby="trend-title" className="form-stack">
              <h2 id="trend-title">Rubric trends</h2>
              {dimensions.map((label, index) => {
                const score = latest.scores[index] ?? 0;
                const old = previous?.scores[index];
                const delta = old === undefined ? null : score - old;
                return (
                  <p key={label}>
                    <strong>{label}</strong> · {score}/3{' '}
                    {delta !== null && (
                      <span className="muted">
                        ({delta > 0 ? '+' : ''}
                        {delta} since previous attempt)
                      </span>
                    )}
                  </p>
                );
              })}
            </section>
            <section aria-labelledby="attempts-title" className="form-stack">
              <h2 id="attempts-title">Saved attempts</h2>
              <ul className="practice-responses">
                {comparable.map((attempt) => (
                  <li key={attempt.id}>
                    <p>
                      <strong>{dateFormat.format(attempt.date)}</strong>
                    </p>
                    <p className="muted">
                      {attempt.scores.join(' / ')}
                      {attempt.retryScore !== null && ` · Retry ${attempt.retryScore}/3`}
                    </p>
                    <button
                      className="secondary"
                      disabled={busy}
                      aria-label={`Delete attempt from ${dateFormat.format(attempt.date)}`}
                      onClick={() =>
                        void remove(() => deleteProgress(attempt.id), 'Attempt deleted.')
                      }
                    >
                      Delete attempt
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <button
              className="danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm('Delete all saved practice progress from this browser?'))
                  void remove(clearProgress, 'Practice progress cleared.');
              }}
            >
              Clear all progress
            </button>
          </>
        ) : (
          <p className="muted">{busy ? 'Loading progress…' : 'No saved attempts.'}</p>
        )}
      </section>
    </main>
  );
}
