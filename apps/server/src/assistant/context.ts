import type { SessionSnapshot } from '@shadow-mind/shared';

// Deliberate manual input only by default; do not silently send transcript history
// or previous answers to a third-party provider. The viewer can submit chosen text.
export function practiceContext(_snapshot: SessionSnapshot, question: string): string {
  return JSON.stringify({ practiceRequest: question });
}
