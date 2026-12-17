import { describe, expect, it, vi } from 'vitest';
import { Coaching } from '../src/coaching/coaching.js';
import { coachingOutputSchemas, parseAssessment, parseRetry } from '../src/coaching/scoring.js';
import type { GenerationInput } from '../src/providers/types.js';

const responses = [
  { step: 0, question: 'What changed?', text: 'After a fictional trial, we used fewer boxes.' },
  { step: 1, question: 'What did you do?', text: 'I created a fictional prototype.' },
];
const grade = {
  score: 2,
  explanation: 'Evidence supports the result.',
  evidence: { step: 0, excerpt: 'we used fewer boxes' },
};
const noEvidence = { score: 0, explanation: 'Evidence is missing.', evidence: null };

describe('coaching evidence', () => {
  it('accepts only scores linked to a verbatim excerpt in the cited response or zero without evidence', () => {
    expect(parseAssessment({ grades: [grade, noEvidence, grade] }, responses)).toHaveLength(3);
    for (const invalid of [
      { ...grade, evidence: { step: 0, excerpt: 'we saved money' } },
      { ...grade, evidence: { ...grade.evidence, step: 1 } },
      { ...grade, evidence: null },
      { ...grade, score: 4 },
    ]) {
      expect(() => parseAssessment({ grades: [grade, noEvidence, invalid] }, responses)).toThrow();
    }
    expect(() => parseAssessment({ grades: [grade, grade] }, responses)).toThrow();
  });

  it('validates retry evidence against the revised answer alone', () => {
    expect(() => parseRetry(grade, { ...responses[1]!, step: 0 })).toThrow();
    expect(parseRetry(noEvidence, responses[0]!)).toEqual(noEvidence);
  });

  it('supplies a grade schema to adapters that require structured output for retry', () => {
    let finish: ((result: { text: string }) => void) | undefined;
    const generate = vi.fn(
      (_id: string, _input: GenerationInput, callback: NonNullable<typeof finish>) => {
        finish = callback;
        return crypto.randomUUID();
      },
    );
    const coaching = new Coaching(
      generate,
      () => {},
      () => {},
    );
    coaching.handle('round', { kind: 'start', track: 'behavioral' });
    for (const step of [0, 1, 2, 3, 4] as const) {
      coaching.handle('round', { kind: 'answer', step, text: 'A synthetic answer.' });
      if (step === 0 || step === 2)
        coaching.handle('round', { kind: 'followup', step, dimension: 0 });
    }
    coaching.handle('round', { kind: 'assess-ai' });
    finish?.({ text: JSON.stringify({ grades: [noEvidence, noEvidence, noEvidence] }) });
    coaching.handle('round', { kind: 'retry-ai', text: 'A revised synthetic answer.' });
    expect(generate.mock.lastCall?.[1]).toMatchObject({
      json: true,
      outputSchema: coachingOutputSchemas.grade,
    });
    finish?.({ text: JSON.stringify(noEvidence) });
    expect(coaching.handle('round', { kind: 'sync' })).toMatchObject({
      next: { kind: 'complete' },
      retry: noEvidence,
    });
  });

  it('rejects malformed model output and ignores late results from ended rounds', () => {
    let finish: ((result: { text: string }) => void) | undefined;
    let published = 0;
    const coaching = new Coaching(
      (_id, _input, callback) => {
        finish = callback;
        return crypto.randomUUID();
      },
      () => {},
      () => {
        published++;
      },
    );
    coaching.handle('round', { kind: 'start', track: 'technical-communication' });
    coaching.handle('round', { kind: 'answer', step: 0, text: 'A fictional choice.' });
    coaching.handle('round', { kind: 'followup-ai', step: 0 });
    finish?.({ text: '{"wrong":"format"}' });
    expect(coaching.handle('round', { kind: 'sync' })).toMatchObject({
      next: { kind: 'followup' },
      job: null,
      notice: 'failed',
    });
    coaching.handle('round', { kind: 'followup-ai', step: 0 });
    coaching.end('round');
    finish?.({ text: '{"dimension":2}' });
    expect(coaching.has('round')).toBe(false);
    expect(published).toBe(1);
  });
});
