import { describe, expect, it } from 'vitest';
import { LIMITS } from '@shadow-mind/shared';
import { normalizeCaption } from '../captions/caption-adapter';

describe('selected visible caption', () => {
  it('normalizes whitespace', () => {
    expect(normalizeCaption('  test\n caption  ')).toBe('test caption');
  });
  it('rejects blank input', () => {
    expect(normalizeCaption(' \n ')).toBeNull();
  });
  it('rejects oversized input instead of silently truncating', () => {
    expect(normalizeCaption('a'.repeat(LIMITS.maxTextChars + 1))).toBeNull();
  });
});
