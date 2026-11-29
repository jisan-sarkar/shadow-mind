import { LIMITS, sessionSnapshotSchema } from '@shadow-mind/shared';
import type { ServerEvent, SessionSnapshot } from '@shadow-mind/shared';

export type Update = { kind: 'applied' | 'ignored' | 'gap'; snapshot: SessionSnapshot };
export function applyUpdate(snapshot: SessionSnapshot, event: ServerEvent): Update {
  if (!('revision' in event) || event.revision <= snapshot.revision)
    return { kind: 'ignored', snapshot };
  if (event.revision !== snapshot.revision + 1 || event.type === 'session.ended')
    return { kind: 'gap', snapshot };
  const next = structuredClone(snapshot);
  switch (event.type) {
    case 'capture.updated':
      next.captureState = event.state;
      break;
    case 'transcript.updated': {
      const index = next.transcripts.findIndex((entry) => entry.id === event.transcript.id);
      if (index < 0) next.transcripts.push(event.transcript);
      else next.transcripts[index] = event.transcript;
      if (next.transcripts.length > LIMITS.maxTranscriptEntries) next.transcripts.shift();
      break;
    }
    case 'assistant.started':
      if (next.answers.some((answer) => answer.id === event.answer.id))
        return { kind: 'gap', snapshot };
      next.answers.push(event.answer);
      if (next.answers.length > LIMITS.maxHistory) next.answers.shift();
      break;
    case 'assistant.delta':
    case 'assistant.finished': {
      const answer = next.answers.find((entry) => entry.id === event.answerId);
      if (!answer || answer.status !== 'streaming') return { kind: 'gap', snapshot };
      if (event.type === 'assistant.delta') answer.text += event.delta;
      else answer.status = event.status;
      break;
    }
  }
  next.revision = event.revision;
  while (new TextEncoder().encode(JSON.stringify(next)).length > LIMITS.maxWireBytes - 4096) {
    if (next.transcripts.length > 1) next.transcripts.shift();
    else if (next.answers.length > 1) next.answers.shift();
    else return { kind: 'gap', snapshot };
  }
  return sessionSnapshotSchema.safeParse(next).success
    ? { kind: 'applied', snapshot: next }
    : { kind: 'gap', snapshot };
}
