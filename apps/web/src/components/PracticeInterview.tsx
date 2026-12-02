import { useEffect, useRef } from 'react';
import { maxPracticeAnswerChars, practiceAnswersSchema, practiceTracks } from '@shadow-mind/shared';
import { useSession } from '../session/useSession';

const announcements = {
  streaming: 'Generating interview feedback.',
  completed: 'Interview feedback is ready.',
  cancelled: 'Interview feedback cancelled.',
  failed: 'Could not generate interview feedback. You can try again.',
};

export function PracticeInterview() {
  const session = useSession();
  const draft = session.practiceDraft;
  const heading = useRef<HTMLHeadingElement>(null);
  const ready = session.phase === 'ready' && session.snapshot !== null;
  const currentStep = draft?.step;
  useEffect(() => {
    if (ready) heading.current?.focus();
  }, [currentStep, ready]);

  if (!ready || !draft) return null;

  const { track, answers: drafts, step } = draft;
  const { label, questions, rubric } = practiceTracks[track];
  const setStep = (next: number) => session.updatePracticeDraft({ ...draft, step: next });
  const review = step === questions.length;
  const answers = practiceAnswersSchema.safeParse(drafts);
  const feedback = session.snapshot?.answers.at(-1);
  const streaming = feedback?.status === 'streaming';
  const completed = feedback?.status === 'completed';
  const busy = session.busy || session.syncing;

  return (
    <section className="form-stack" aria-labelledby="practice-step">
      <p className="muted">{label}</p>
      <h2 id="practice-step" tabIndex={-1} ref={heading}>
        {review ? 'Review your answers' : `Question ${step + 1} of ${questions.length}`}
      </h2>
      {review && answers.success ? (
        <>
          <ol className="practice-responses">
            {questions.map((question, index) => (
              <li key={question}>
                <strong>{question}</strong>
                <p className="practice-text">{answers.data[index]}</p>
                <button
                  className="secondary"
                  aria-label={`Edit answer ${index + 1}`}
                  disabled={busy || streaming || completed}
                  onClick={() => setStep(index)}
                >
                  Edit answer
                </button>
              </li>
            ))}
          </ol>
          <fieldset>
            <legend>Self-review checklist</legend>
            {rubric.map((item) => (
              <label className="check-row" key={item}>
                <input type="checkbox" />
                {item}
              </label>
            ))}
          </fieldset>
          <div className="form-stack">
            <h3>AI feedback</h3>
            <p className="muted">
              Generating feedback sends the three answers shown above to the configured AI provider.
              Use fictional or non-sensitive examples. You can finish with self-review alone.
              Feedback is available until the interview ends.
            </p>
            <p className={feedback ? 'muted' : 'sr-only'} aria-live="polite" aria-atomic="true">
              {feedback ? announcements[feedback.status] : ''}
            </p>
            {feedback && (streaming || completed) && (
              <p className="practice-text" aria-label="Interview feedback">
                {feedback.text || 'Preparing feedback…'}
              </p>
            )}
            {streaming && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void session.send({ type: 'assistant.cancel', answerId: feedback.id })
                }
              >
                Cancel feedback
              </button>
            )}
            {!streaming && !completed && (
              <button
                className="primary"
                disabled={busy}
                onClick={() =>
                  void session.send({ type: 'practice.debrief', track, answers: answers.data })
                }
              >
                {feedback ? 'Retry feedback' : 'Generate feedback'}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <label htmlFor="mock-answer">{questions[step]}</label>
          <textarea
            id="mock-answer"
            autoComplete="off"
            rows={6}
            maxLength={maxPracticeAnswerChars}
            value={drafts[step]}
            onChange={(event) => {
              const value = event.target.value;
              session.updatePracticeDraft({
                ...draft,
                answers: drafts.map((answer, index) => (index === step ? value : answer)),
              });
            }}
          />
          <div className="actions">
            <button className="secondary" disabled={step === 0} onClick={() => setStep(step - 1)}>
              Previous question
            </button>
            {step < questions.length - 1 && (
              <button className="secondary" onClick={() => setStep(step + 1)}>
                Next question
              </button>
            )}
            <button
              className="primary"
              disabled={!answers.success}
              onClick={() => setStep(questions.length)}
            >
              Review answers
            </button>
          </div>
        </>
      )}
    </section>
  );
}
