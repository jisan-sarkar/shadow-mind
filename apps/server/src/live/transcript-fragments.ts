import type { Transcript } from '@shadow-mind/shared';

export const SOURCE_MATCH_WINDOW_MS = 5_000;
export type Fragment = Pick<Transcript, 'text' | 'source' | 'timestamp'> & {
  capturedAt?: number;
  id?: string;
  relatedIds?: string[];
};

function tokens(text: string) {
  return [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
}

function words(text: string) {
  return tokens(text).map(([word]) => word.toLowerCase());
}

function distinctive(overlap: string[]): boolean {
  return new Set(overlap).size >= 2 && overlap.some((word) => word.length >= 4);
}

export function protectedTerms(text: string): string {
  return (
    text.toLowerCase().match(/\d+|\b(?:not|never|no|without|cannot)\b|[+*/%=<>^&|!~-]/g) ?? []
  ).join();
}

// Direction matters: keep an incoming fragment if it adds new words at either boundary.
export function isCoveredBy(previous: string, incoming: string): boolean {
  const earlier = words(previous);
  const next = words(incoming);
  if (!next.length || protectedTerms(previous) !== protectedTerms(incoming)) return false;
  if (earlier.length === next.length) return earlier.every((word, index) => word === next[index]);
  if (earlier.length < next.length || !distinctive(next)) return false;
  return (
    next.every((word, index) => word === earlier[index]) ||
    next.every((word, index) => word === earlier[earlier.length - next.length + index])
  );
}

function join(first: Fragment, second: Fragment): string | undefined {
  const leftText = first.text.replace(/(?:\.{3}|…)\s*$/, '');
  const left = tokens(leftText);
  const right = tokens(second.text);
  // Join two fragments within a sentence. End punctuation on the right is allowed.
  const lastRight = right.at(-1);
  if (!lastRight || /[.!?]/.test(leftText) || /[.!?]/.test(second.text.slice(0, lastRight.index)))
    return undefined;
  const leftWords = left.map(([word]) => word.toLowerCase());
  const rightWords = right.map(([word]) => word.toLowerCase());
  // Each side must contribute words beyond the shared phrase.
  for (let size = Math.min(left.length, right.length) - 1; size >= 2; size--) {
    const overlap = rightWords.slice(0, size);
    if (
      !distinctive(overlap) ||
      overlap.some((word, index) => word !== leftWords[left.length - size + index])
    )
      continue;
    const beforeMatch = left[left.length - size - 1]!;
    const matchStart = left[left.length - size]!.index;
    const matchEnd = right[size - 1]!;
    const afterMatch = right[size]!.index;
    // A shared token may be part of a hyphenated word or contraction; do not cut through it.
    if (
      !/\s/.test(leftText.slice(beforeMatch.index + beforeMatch[0].length, matchStart)) ||
      !/\s/.test(second.text.slice(matchEnd.index + matchEnd[0].length, afterMatch))
    )
      continue;
    const audioFirst = first.source === 'remote_audio';
    const prefix = audioFirst ? leftText.slice(0, matchStart) : leftText;
    const suffix = audioFirst ? second.text : second.text.slice(afterMatch);
    return `${prefix.trimEnd()} ${suffix.trimStart()}`;
  }
  return undefined;
}

export function reconcileFragments(
  retained: readonly Fragment[],
  incoming: Fragment,
): Fragment | undefined {
  if (
    incoming.capturedAt === undefined ||
    (incoming.source !== 'caption' && incoming.source !== 'remote_audio')
  )
    return undefined;
  const otherSource = incoming.source === 'caption' ? 'remote_audio' : 'caption';
  const candidates = new Map<string, Fragment>();
  for (const previous of retained) {
    if (
      previous.capturedAt === undefined ||
      previous.source !== otherSource ||
      Math.abs(previous.capturedAt - incoming.capturedAt) > SOURCE_MATCH_WINDOW_MS
    )
      continue;
    const forward = join(previous, incoming);
    const reverse = join(incoming, previous);
    if (forward && reverse) return undefined;
    const joined = forward ?? reverse;
    if (joined) candidates.set(joined, previous);
  }
  if (candidates.size !== 1) return undefined;
  const [text, previous] = candidates.entries().next().value!;
  // The reconciled text can join the caption continuation, but is no longer a single-source sample.
  return {
    source: 'caption',
    text,
    timestamp: incoming.timestamp,
    relatedIds: [previous.id, incoming.id].filter((id): id is string => id !== undefined),
  };
}
