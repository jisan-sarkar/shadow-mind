import type { Answer } from '@shadow-mind/shared';
import { AnswerCard } from './AnswerCard';
export function QuestionHistory({
  answers,
  disabled,
  cancel,
}: {
  answers: Answer[];
  disabled: boolean;
  cancel: (id: string) => void;
}) {
  return (
    <section className="panel" aria-labelledby="history-title">
      <div className="panel-heading">
        <h2 id="history-title">Question history</h2>
        <span className="muted">{answers.length} requests</span>
      </div>
      {answers.length === 0 ? (
        <p className="empty">No requests yet. Submit a practice question to get started.</p>
      ) : (
        <div className="history">
          {[...answers].reverse().map((answer) =>
            answer.id === answers.at(-1)?.id ? (
              <AnswerCard key={answer.id} answer={answer} disabled={disabled} onCancel={cancel} />
            ) : (
              <details key={answer.id}>
                <summary>{answer.question}</summary>
                <AnswerCard answer={answer} disabled={disabled} onCancel={cancel} />
              </details>
            ),
          )}
        </div>
      )}
    </section>
  );
}
