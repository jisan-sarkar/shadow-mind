import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  coachingRetryDimension,
  coachingRubrics,
  maxPracticeAnswerChars,
} from '@shadow-mind/shared';
import type {
  CoachingAction,
  CoachingRound,
  CoachingScore,
  CoachingScores,
} from '@shadow-mind/shared';
import { useSession } from '../session/useSession';
import { saveProgress } from '../lib/practice-progress';

export function ScoreChoice({
  label,
  anchors,
  value,
  onChange,
}: {
  label: string;
  anchors: readonly string[];
  value: CoachingScore | null;
  onChange: (score: CoachingScore) => void;
}) {
  return (
    <label className="form-stack">
      {label}
      <select
        value={value ?? ''}
        onChange={(event) => {
          if (event.target.value !== '') onChange(Number(event.target.value) as CoachingScore);
        }}
      >
        <option value="">Select a score</option>
        {anchors.map((anchor, index) => (
          <option key={anchor} value={index}>
            {index} · {anchor}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CoachReview({
  round,
  busy,
  send,
}: {
  round: CoachingRound;
  busy: boolean;
  send: (action: CoachingAction) => void;
}) {
  const [scores, setScores] = useState<
    [CoachingScore | null, CoachingScore | null, CoachingScore | null]
  >([null, null, null]);
  return (
    <div className="form-stack">
      <ol className="practice-responses">
        {round.responses.map(({ step, question, text }) => (
          <li key={step}>
            <strong>{question}</strong>
            <p className="practice-text">{text}</p>
          </li>
        ))}
      </ol>
      <button className="primary" disabled={busy} onClick={() => send({ kind: 'assess-ai' })}>
        Score with AI
      </button>
      <p className="muted">
        Score with AI sends the five responses above to the configured AI provider.
      </p>
      <fieldset className="form-stack" disabled={busy}>
        <legend>Score your own interview</legend>
        {coachingRubrics[round.track].map(({ label, anchors }, index) => (
          <ScoreChoice
            key={label}
            label={label}
            anchors={anchors}
            value={scores[index] ?? null}
            onChange={(score) => {
              setScores((previous) => {
                const updated = [...previous] as typeof previous;
                updated[index] = score;
                return updated;
              });
            }}
          />
        ))}
        <button
          className="secondary"
          disabled={scores.some((score) => score === null)}
          onClick={() => {
            if (scores.every((score) => score !== null))
              send({ kind: 'assess', scores: scores as CoachingScores });
          }}
        >
          Save self-assessment to this interview
        </button>
      </fieldset>
    </div>
  );
}

export function CoachAssessment({
  round,
  busy,
  send,
}: {
  round: CoachingRound;
  busy: boolean;
  send: (action: CoachingAction) => void;
}) {
  const { assessment, next, retry } = round;
  const session = useSession();
  const [score, setScore] = useState<CoachingScore | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  if (!assessment) return null;
  const rubric = coachingRubrics[round.track];
  const dimension = coachingRetryDimension(assessment.grades);
  const draft = session.coachDraft?.key === 'retry' ? session.coachDraft.text : '';
  const attemptId = session.snapshot?.sessionId;

  async function save() {
    if (!attemptId || !assessment) return;
    setSaving(true);
    setNotice('');
    try {
      await saveProgress({
        id: attemptId,
        date: round.startedAt,
        track: round.track,
        rubricVersion: round.rubricVersion,
        source: assessment.source,
        scores: [
          assessment.grades[0].score,
          assessment.grades[1].score,
          assessment.grades[2].score,
        ],
        retryScore: retry?.score ?? null,
      });
      setNotice('Progress saved in this browser.');
    } catch {
      setNotice('Progress was not saved. Your debrief is still available.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-stack">
      <p className="muted">{assessment.source === 'ai' ? 'AI assessment' : 'Self-assessment'}</p>
      <dl className="form-stack">
        {rubric.map(({ label }, index) => {
          const grade = assessment.grades[index];
          if (!grade) return null;
          return (
            <div key={label} className="form-stack">
              <dt>
                <strong>
                  {label} · {grade.score}/3
                </strong>
              </dt>
              <dd>{grade.explanation}</dd>
              {grade.evidence && (
                <dd className="practice-text">
                  Response {grade.evidence.step + 1} · <q>{grade.evidence.excerpt}</q>
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      <section aria-labelledby="retry-title" className="form-stack">
        <h3 id="retry-title">Targeted retry · {rubric[dimension].label}</h3>
        {next.kind === 'retry' && (
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && draft.trim()) {
                if (assessment.source === 'ai') send({ kind: 'retry-ai', text: draft });
                else if (score !== null) send({ kind: 'retry', text: draft, score });
              }
            }}
          >
            <label htmlFor="coach-retry">{next.question}</label>
            <textarea
              id="coach-retry"
              autoComplete="off"
              maxLength={maxPracticeAnswerChars}
              rows={5}
              value={draft}
              onChange={(event) =>
                session.updateCoachDraft({ key: 'retry', text: event.target.value })
              }
            />
            {assessment.source === 'self' ? (
              <ScoreChoice
                label="Score your retry"
                anchors={rubric[dimension].anchors}
                value={score}
                onChange={setScore}
              />
            ) : (
              <p className="muted">AI scores this dimension using only the revised answer above.</p>
            )}
            <button
              className="primary"
              disabled={busy || !draft.trim() || (assessment.source === 'self' && score === null)}
            >
              {assessment.source === 'ai' ? 'Score retry with AI' : 'Complete retry'}
            </button>
          </form>
        )}
        {retry && (
          <>
            <p>
              Original score <strong>{assessment.grades[dimension].score}/3</strong> · Retry score{' '}
              <strong>{retry.score}/3</strong>
            </p>
            <p>{retry.explanation}</p>
            {retry.evidence && (
              <blockquote className="practice-text">
                <q>{retry.evidence.excerpt}</q>
              </blockquote>
            )}
          </>
        )}
      </section>
      <section className="form-stack" aria-label="Save progress">
        <p className="muted">
          Save scores and retry completion to this browser. Answers, excerpts, and written feedback
          are not saved.
        </p>
        <button className="secondary" disabled={busy || saving} onClick={() => void save()}>
          Save progress
        </button>
        <p aria-live="polite" className={notice ? 'muted' : 'sr-only'}>
          {notice}
        </p>
        <Link to="/practice/progress">View practice progress</Link>
      </section>
    </div>
  );
}
