import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Answer } from '@shadow-mind/shared';
import { AnswerCard } from '../src/components/AnswerCard';
import { ManualInput } from '../src/components/ManualInput';
import { QuestionHistory } from '../src/components/QuestionHistory';
const answer: Answer = {
  id: '00000000-0000-4000-8000-000000000001',
  question: 'Explain queues',
  text: '<script>alert(1)</script>',
  status: 'streaming',
  timestamp: 1,
};
describe('assistant display', () => {
  it('escapes model content rather than rendering HTML', () => {
    const html = renderToStaticMarkup(
      <AnswerCard answer={answer} disabled={false} onCancel={() => {}} />,
    );
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
  });
  it('offers cancellation only while generating', () => {
    expect(
      renderToStaticMarkup(<AnswerCard answer={answer} disabled={false} onCancel={() => {}} />),
    ).toContain('Cancel generation');
    expect(
      renderToStaticMarkup(
        <AnswerCard
          answer={{ ...answer, status: 'completed' }}
          disabled={false}
          onCancel={() => {}}
        />,
      ),
    ).not.toContain('Cancel generation');
  });
  it('disables disconnected manual controls', () => {
    expect(renderToStaticMarkup(<ManualInput disabled onSubmit={async () => false} />)).toContain(
      'disabled',
    );
  });
  it('provides an empty history state', () => {
    expect(
      renderToStaticMarkup(<QuestionHistory answers={[]} disabled cancel={() => {}} />),
    ).toContain('No requests yet');
  });
});
