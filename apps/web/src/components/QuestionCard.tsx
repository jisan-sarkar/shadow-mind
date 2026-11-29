import type { Answer } from '@shadow-mind/shared';
export function QuestionCard({ answer }: { answer: Answer }) {
  return (
    <header className="question">
      <p className="eyebrow">Practice request</p>
      <h3>{answer.question}</h3>
      <small className="muted">{new Date(answer.timestamp).toLocaleTimeString()}</small>
    </header>
  );
}
