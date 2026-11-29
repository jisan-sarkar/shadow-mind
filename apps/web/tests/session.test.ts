import { describe, expect, it } from 'vitest';
import { LIMITS, PROTOCOL_VERSION } from '@shadow-mind/shared';
import type { Answer, SessionSnapshot, Transcript } from '@shadow-mind/shared';
import { applyUpdate } from '../src/session/session.reducer';
const version = PROTOCOL_VERSION;
const id = '00000000-0000-4000-8000-000000000001';
const answerId = '00000000-0000-4000-8000-000000000002';
const transcriptId = '00000000-0000-4000-8000-000000000003';
const initial = (): SessionSnapshot => ({
  sessionId: id,
  revision: 0,
  expiresAt: 10000,
  captureState: 'idle',
  transcripts: [],
  answers: [],
});
const answer: Answer = {
  id: answerId,
  question: 'Practice question',
  text: '',
  status: 'streaming',
  timestamp: 1,
};
const transcript: Transcript = {
  id: transcriptId,
  source: 'caption',
  text: 'Partial',
  final: false,
  timestamp: 1,
};

describe('session updates', () => {
  it('applies a capture revision immutably', () => {
    const original = initial();
    expect(
      applyUpdate(original, { version, type: 'capture.updated', revision: 1, state: 'active' }),
    ).toMatchObject({ kind: 'applied', snapshot: { revision: 1, captureState: 'active' } });
    expect(original.captureState).toBe('idle');
  });
  it('ignores old revisions', () => {
    const snapshot = { ...initial(), revision: 4 };
    expect(
      applyUpdate(snapshot, { version, type: 'capture.updated', revision: 3, state: 'paused' }),
    ).toEqual({ kind: 'ignored', snapshot });
  });
  it('signals missing revisions rather than guessing state', () => {
    expect(
      applyUpdate(initial(), { version, type: 'capture.updated', revision: 3, state: 'active' })
        .kind,
    ).toBe('gap');
  });
  it('upserts a final transcript under the original ID', () => {
    const s = applyUpdate(initial(), {
      version,
      type: 'transcript.updated',
      revision: 1,
      transcript,
    }).snapshot;
    const final = { ...transcript, text: 'Final', final: true };
    expect(
      applyUpdate(s, { version, type: 'transcript.updated', revision: 2, transcript: final })
        .snapshot.transcripts,
    ).toEqual([final]);
  });
  it('appends deltas and terminates a response', () => {
    const started = applyUpdate(initial(), {
      version,
      type: 'assistant.started',
      revision: 1,
      answer: { ...answer, text: '', status: 'streaming' },
    }).snapshot;
    const delta = applyUpdate(started, {
      version,
      type: 'assistant.delta',
      revision: 2,
      answerId,
      delta: 'Guidance',
    }).snapshot;
    const end = applyUpdate(delta, {
      version,
      type: 'assistant.finished',
      revision: 3,
      answerId,
      status: 'completed',
    }).snapshot;
    expect(end.answers).toEqual([{ ...answer, text: 'Guidance', status: 'completed' }]);
    expect(
      applyUpdate(end, { version, type: 'assistant.delta', revision: 4, answerId, delta: 'late' })
        .kind,
    ).toBe('gap');
  });
  it('requests synchronization for a delta without a known answer', () => {
    expect(
      applyUpdate(initial(), {
        version,
        type: 'assistant.delta',
        revision: 1,
        answerId,
        delta: 'missing',
      }).kind,
    ).toBe('gap');
  });
  it('rejects an accumulated answer above its schema limit', () => {
    const snapshot = {
      ...initial(),
      answers: [{ ...answer, text: 'x'.repeat(LIMITS.maxAnswerChars) }],
    };
    expect(
      applyUpdate(snapshot, { version, type: 'assistant.delta', revision: 1, answerId, delta: 'x' })
        .kind,
    ).toBe('gap');
  });
  it('bounds transcript history', () => {
    const snapshot = {
      ...initial(),
      transcripts: Array.from({ length: LIMITS.maxTranscriptEntries }, (_, n) => ({
        ...transcript,
        id: `00000000-0000-4000-8000-${String(n + 100).padStart(12, '0')}`,
      })),
    };
    const updated = applyUpdate(snapshot, {
      version,
      type: 'transcript.updated',
      revision: 1,
      transcript,
    }).snapshot;
    expect(updated.transcripts).toHaveLength(LIMITS.maxTranscriptEntries);
    expect(updated.transcripts.at(-1)).toEqual(transcript);
  });
});
