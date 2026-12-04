import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { interviewTopics } from '@shadow-mind/shared';
import { recordQuestion } from '@shadow-mind/ui';
import type {
  InterviewCommand,
  InterviewSetup,
  InterviewState,
  KnowledgeCatalog,
} from '@shadow-mind/shared';
import AnswerContent from '../components/AnswerContent';
import { historyRequest, practiceVoice } from '../lib/history';

type SetupDraft = Omit<InterviewSetup, 'authorized'>;
const defaults: SetupDraft = {
  topic: 'General technical',
  role: '',
  experience: 'mid-level',
  difficulty: 'standard',
  mode: 'guided',
  language: '',
  count: 4,
  background: '',
  job: '',
  instructions: '',
};

export default function PracticePage() {
  const [setup, setSetup] = useState(defaults);
  const [round, setRound] = useState<InterviewState | null>(null);
  const [profiles, setProfiles] = useState<KnowledgeCatalog['profiles']>();
  const [answer, setAnswer] = useState('');
  const [authorized, authorize] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [stopRecording, setStopRecording] = useState<() => void>();
  const recording = useRef<AbortController>(null);
  useEffect(() => {
    const abort = new AbortController();
    void Promise.all([
      historyRequest<InterviewState | null>(
        { type: 'interview', command: { action: 'status' } },
        abort.signal,
      ),
      historyRequest<KnowledgeCatalog & { voice: boolean }>(
        { type: 'practice-profiles' },
        abort.signal,
      ),
    ])
      .then(([current, catalog]) => {
        setRound(current);
        setProfiles(catalog.profiles);
        setVoiceEnabled(catalog.voice);
      })
      .catch((error: Error) => {
        if (!abort.signal.aborted) setNotice(error.message);
      });
    return () => {
      abort.abort();
      recording.current?.abort();
    };
  }, []);
  const update = <K extends keyof SetupDraft>(key: K, value: SetupDraft[K]) =>
    setSetup((current) => ({ ...current, [key]: value }));
  const run = async (command: InterviewCommand) => {
    setNotice('');
    setWorking(true);
    try {
      const next = await historyRequest<InterviewState | null>({ type: 'interview', command });
      setRound(next);
      if (command.action === 'respond' || command.action === 'skip') setAnswer('');
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : 'Practice could not continue.');
    } finally {
      setWorking(false);
    }
  };
  const canFinish = round?.responses.some(({ answer }) => answer);
  const dictate = async (id: string) => {
    if (working || recording.current) return;
    const controller = new AbortController();
    recording.current = controller;
    setWorking(true);
    setNotice('');
    try {
      const pcm = await recordQuestion(controller.signal, (stop) => setStopRecording(() => stop));
      setStopRecording(undefined);
      const { text } = await practiceVoice(id, pcm, controller.signal);
      setAnswer((current) => [current, text].filter(Boolean).join(' ').slice(0, 2200));
      setNotice('Review the transcription before submitting your answer.');
    } catch (cause) {
      if (!controller.signal.aborted)
        setNotice(cause instanceof Error ? cause.message : 'Could not record an answer.');
    } finally {
      recording.current = null;
      setStopRecording(undefined);
      setWorking(false);
    }
  };
  return (
    <main className="history-shell" id="main-content" tabIndex={-1}>
      <header className="history-header">
        <h1>Interview practice</h1>
        <nav aria-label="Companion navigation">
          <Link to="/live">Current session</Link>{' '}
          <Link to="/history?category=practice">Practice history</Link>{' '}
          <Link to="/settings?section=data">Data settings</Link>
        </nav>
      </header>
      <p role="status">
        {stopRecording
          ? 'Recording your answer…'
          : working
            ? 'Waiting for the practice response…'
            : notice}
      </p>
      {!profiles && (
        <p>Open History from the extension, then choose Practice to authorize this browser tab.</p>
      )}
      {profiles && (!round || round.status === 'complete') && (
        <>
          {round?.feedback && (
            <section className="history-panel">
              <h2>AI practice feedback</h2>
              <p>
                Use this qualitative feedback to guide practice. Review the source answers alongside
                it.
              </p>
              <AnswerContent text={round.feedback} />
              <div className="history-actions">
                <button
                  onClick={() =>
                    void navigator.clipboard.writeText(round.feedback!).then(
                      () => setNotice('Feedback copied.'),
                      () => setNotice('Could not copy feedback.'),
                    )
                  }
                >
                  Copy feedback
                </button>
                {round.archived && (
                  <Link to={'/history/' + round.id + '?view=summary'}>
                    View and export in History
                  </Link>
                )}
              </div>
            </section>
          )}
          <form
            className="history-panel"
            onSubmit={(event) => {
              event.preventDefault();
              if (authorized) void run({ action: 'setup', setup: { ...setup, authorized: true } });
            }}
          >
            <h2>Set up a practice round</h2>
            <div className="history-filters">
              <label>
                Interview type
                <select
                  value={setup.topic}
                  onChange={(e) => update('topic', e.target.value as SetupDraft['topic'])}
                >
                  {interviewTopics.map((topic) => (
                    <option key={topic}>{topic}</option>
                  ))}
                </select>
              </label>
              <label>
                Target role
                <input
                  value={setup.role}
                  maxLength={100}
                  onChange={(e) => update('role', e.target.value)}
                />
              </label>
              <label>
                Experience
                <select
                  value={setup.experience}
                  onChange={(e) => update('experience', e.target.value as SetupDraft['experience'])}
                >
                  <option value="early-career">Early career</option>
                  <option value="mid-level">Mid-level</option>
                  <option value="senior">Senior</option>
                </select>
              </label>
              <label>
                Difficulty
                <select
                  value={setup.difficulty}
                  onChange={(e) => update('difficulty', e.target.value as SetupDraft['difficulty'])}
                >
                  <option value="introductory">Introductory</option>
                  <option value="standard">Standard</option>
                  <option value="challenging">Challenging</option>
                </select>
              </label>
              <label>
                Practice mode
                <select
                  value={setup.mode}
                  onChange={(e) => update('mode', e.target.value as SetupDraft['mode'])}
                >
                  <option value="guided">Guided practice</option>
                  <option value="simulation">Simulation</option>
                </select>
              </label>
              <label>
                Programming language
                <input
                  value={setup.language}
                  maxLength={60}
                  onChange={(e) => update('language', e.target.value)}
                />
              </label>
              <label>
                Question count
                <input
                  type="number"
                  min={2}
                  max={8}
                  value={setup.count}
                  onChange={(e) => update('count', Number(e.target.value))}
                />
              </label>
              <label>
                Context profile
                <select
                  value={setup.profile ?? ''}
                  onChange={(e) => update('profile', e.target.value || undefined)}
                >
                  <option value="">None</option>
                  {profiles.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <details className="history-panel">
              <summary>Resume, job description, and practice instructions</summary>
              <div className="history-filters">
                <label>
                  Resume context
                  <textarea
                    value={setup.background}
                    maxLength={2500}
                    onChange={(e) => update('background', e.target.value)}
                  />
                </label>
                <label>
                  Job description
                  <textarea
                    value={setup.job}
                    maxLength={2500}
                    onChange={(e) => update('job', e.target.value)}
                  />
                </label>
                <label>
                  Practice instructions
                  <textarea
                    value={setup.instructions}
                    maxLength={600}
                    onChange={(e) => update('instructions', e.target.value)}
                  />
                </label>
              </div>
            </details>
            <label className="history-check">
              <input
                type="checkbox"
                checked={authorized}
                onChange={(e) => authorize(e.target.checked)}
              />
              I agree to send my selected context and practice answers to the configured AI
              provider.
            </label>
            <button disabled={working || !authorized}>Start practice</button>
          </form>
        </>
      )}
      {round && round.status !== 'complete' && (
        <>
          <section className="history-panel">
            <h2>
              {round.status === 'ready'
                ? 'Ready for feedback'
                : round.status === 'paused'
                  ? 'Practice paused'
                  : round.status === 'between'
                    ? 'Ready for the next question'
                    : 'Question ' + (round.responses.length + 1) + ' of ' + round.count}
            </h2>
            {round.question && (
              <p dir="auto" aria-live="polite">
                {round.question}
              </p>
            )}
            {round.questionUnavailable && (
              <p role="alert">
                Your response was saved.{' '}
                {round.questionUnavailable === 'usage-limit'
                  ? 'Review your personal request limits to continue.'
                  : 'The configured AI provider could not generate the next question.'}
              </p>
            )}
            {round.guidance && (
              <p dir="auto">
                <strong>Guided feedback</strong> {round.guidance}
              </p>
            )}
            {round.hint && (
              <p dir="auto">
                <strong>Hint</strong> {round.hint}
              </p>
            )}
            {round.status === 'active' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run({
                    action: 'respond',
                    id: round.id,
                    number: round.responses.length + 1,
                    answer,
                  });
                }}
              >
                {voiceEnabled && Boolean(navigator.mediaDevices?.getUserMedia) && (
                  <p>
                    Voice records a short clip and sends it to the configured speech provider. You
                    review the transcript before submitting.
                  </p>
                )}
                <label className="practice-answer">
                  Your answer
                  <textarea
                    required
                    value={answer}
                    maxLength={2200}
                    onChange={(e) => setAnswer(e.target.value)}
                  />
                </label>
                <div className="history-actions">
                  {voiceEnabled &&
                    Boolean(navigator.mediaDevices?.getUserMedia) &&
                    (stopRecording ? (
                      <>
                        <button type="button" onClick={stopRecording}>
                          Stop and transcribe
                        </button>
                        <button type="button" onClick={() => recording.current?.abort()}>
                          Cancel recording
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={working}
                        title="Sends one recording to the configured speech provider for review"
                        onClick={() => void dictate(round.id)}
                      >
                        Record answer for transcription
                      </button>
                    ))}
                  <button disabled={working || !answer.trim()}>Submit answer</button>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() =>
                      void run({ action: 'skip', id: round.id, number: round.responses.length + 1 })
                    }
                  >
                    Skip question
                  </button>
                  {round.mode === 'guided' && !round.hint && (
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => void run({ action: 'hint', id: round.id })}
                    >
                      Get hint
                    </button>
                  )}
                </div>
              </form>
            )}
            <div className="history-actions">
              {round.status === 'between' && (
                <button
                  disabled={working}
                  onClick={() => void run({ action: 'next', id: round.id })}
                >
                  Get next question
                </button>
              )}
              {round.status === 'active' && (
                <button
                  disabled={working}
                  onClick={() => void run({ action: 'pause', id: round.id })}
                >
                  Pause
                </button>
              )}
              {round.status === 'paused' && (
                <button
                  disabled={working}
                  onClick={() => void run({ action: 'resume', id: round.id })}
                >
                  Resume
                </button>
              )}
              {canFinish && (
                <button
                  disabled={working}
                  onClick={() => void run({ action: 'finish', id: round.id })}
                >
                  End practice and get feedback
                </button>
              )}
              <button
                disabled={working}
                onClick={() => {
                  if (window.confirm('Discard this practice round?'))
                    void run({ action: 'discard', id: round.id });
                }}
              >
                Discard round
              </button>
            </div>
          </section>
          {!!round.responses.length && (
            <section className="history-panel">
              <h2>Previous responses</h2>
              <ol>
                {round.responses.map(({ id, question, answer: text }) => (
                  <li key={id}>
                    <p dir="auto">
                      <strong>{question}</strong>
                    </p>
                    <p dir="auto">{text ?? 'Skipped'}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      )}
    </main>
  );
}
