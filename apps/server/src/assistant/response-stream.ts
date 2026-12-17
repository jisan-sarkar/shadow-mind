import { LIMITS } from '@shadow-mind/shared';

// Split by UTF-16 units without cutting a surrogate pair at a chunk boundary.
export function* boundedDeltas(value: string, remaining: number): Generator<string> {
  let offset = 0;
  const limit = Math.min(remaining, value.length);
  while (offset < limit) {
    let end = Math.min(offset + LIMITS.maxDeltaChars, limit);
    if (end < value.length && /[\uD800-\uDBFF]/.test(value.charAt(end - 1))) end--;
    if (end <= offset) break;
    yield value.slice(offset, end);
    offset = end;
  }
}
