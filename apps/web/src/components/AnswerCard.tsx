import { lazy, Suspense } from 'react';
import type { Answer } from '@shadow-mind/shared';
import { QuestionCard } from './QuestionCard';

const AnswerContent = lazy(() => import('./AnswerContent'));
export function AnswerCard({
  answer,
  disabled,
  onCancel,
}: {
  answer: Answer;
  disabled: boolean;
  onCancel: (id: string) => void;
}) {
  return (
    <article className="answer">
      <QuestionCard answer={answer} />
      <div className="answer-heading">
        <h4>AI guidance</h4>
        <span className="status-pill" role="status">
          {answer.status === 'streaming' ? 'Generating' : answer.status}
        </span>
      </div>
      <div className="answer-text" aria-label="AI guidance">
        {answer.status === 'streaming' ? (
          answer.text || 'Preparing response…'
        ) : (
          <Suspense fallback={answer.text || 'No response was produced.'}>
            <AnswerContent text={answer.text} />
          </Suspense>
        )}
      </div>
      {answer.status === 'streaming' && (
        <button className="secondary" disabled={disabled} onClick={() => onCancel(answer.id)}>
          Cancel generation
        </button>
      )}
    </article>
  );
}
