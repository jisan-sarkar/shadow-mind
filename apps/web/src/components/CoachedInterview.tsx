import { useEffect, useRef } from 'react';
import { coachingRubrics, maxPracticeAnswerChars, practiceTracks } from '@shadow-mind/shared';
import type { CoachingAction } from '@shadow-mind/shared';
import { useSession } from '../session/useSession';
import { CoachAssessment, CoachReview } from './CoachAssessment';

const notices = {
  failed:
    'The AI response could not be verified or completed. Try again or continue without it where available.',
  'rate-limited': 'The AI provider is rate-limiting requests. Try again later.',
  cancelled: 'AI request cancelled.',
};
const dimensions = [0, 1, 2] as const;

export function CoachedInterview() {
  const session = useSession();
  const round = session.coachRound;
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = session.phase === 'ready';
  const stage = round?.next.kind;
  const step =
    round?.next.kind === 'answer' || round?.next.kind === 'followup' ? round.next.step : null;
  useEffect(() => {
    if (ready) heading.current?.focus();
  }, [ready, stage, step]);

  if (!ready || !round) return null;
  const { next } = round;
  const busy = session.busy || session.syncing || round.job !== null;
  const send = (action: CoachingAction) => {
    void session.send({ type: 'coach.action', action });
  };
  const key = String(step);
  const draft = session.coachDraft?.key === key ? session.coachDraft.text : '';
  const title =
    next.kind === 'answer'
      ? next.step % 2
        ? 'Follow-up question'
        : `Question ${next.step / 2 + 1} of 3`
      : next.kind === 'followup'
        ? 'Choose a follow-up'
        : next.kind === 'review'
          ? 'Review your responses'
          : 'Interview scorecard';

  return (
    <section className="form-stack" aria-labelledby="coach-step">
      <p className="muted">{practiceTracks[round.track].label}</p>
      <h2 id="coach-step" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p
        aria-live="polite"
        aria-atomic="true"
        className={round.job || round.notice ? 'muted' : 'sr-only'}
      >
        {round.job ? 'AI is working.' : round.notice ? notices[round.notice] : ''}
      </p>
      {round.job && (
        <button
          className="secondary"
          disabled={session.busy}
          onClick={() => {
            if (round.job) send({ kind: 'cancel', id: round.job.id });
          }}
        >
          Cancel AI request
        </button>
      )}
      {next.kind === 'answer' && (
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && draft.trim()) send({ kind: 'answer', step: next.step, text: draft });
          }}
        >
          <label htmlFor="coach-answer">{next.question}</label>
          <textarea
            id="coach-answer"
            autoComplete="off"
            rows={6}
            maxLength={maxPracticeAnswerChars}
            value={draft}
            onChange={(event) => session.updateCoachDraft({ key, text: event.target.value })}
          />
          <button className="primary" disabled={busy || !draft.trim()}>
            Submit answer
          </button>
        </form>
      )}
      {next.kind === 'followup' && (
        <div className="form-stack">
          <p className="practice-text">{round.responses[next.step]?.text}</p>
          <p className="muted">
            Ask AI to select a follow-up using only the answer above, or choose an area to clarify.
          </p>
          <button
            className="primary"
            disabled={busy}
            onClick={() => send({ kind: 'followup-ai', step: next.step })}
          >
            Choose with AI
          </button>
          <fieldset className="form-stack" disabled={busy}>
            <legend>Choose an area yourself</legend>
            {dimensions.map((dimension) => (
              <button
                className="secondary"
                key={dimension}
                onClick={() => send({ kind: 'followup', step: next.step, dimension })}
              >
                {coachingRubrics[round.track][dimension].label}
              </button>
            ))}
          </fieldset>
        </div>
      )}
      {next.kind === 'review' && <CoachReview round={round} busy={busy} send={send} />}
      {round.assessment && <CoachAssessment round={round} busy={busy} send={send} />}
    </section>
  );
}
