import { expect, it } from 'vitest';
import {
  analysisInputSchema,
  maxAttachmentBytes,
  maxAttachments,
  maxSelectionChars,
} from '../src/analysis-input.js';

it('preserves explicitly selected whitespace and rejects empty or oversized inputs', () => {
  const text = '  const row = 1;\n    return row;\n';
  expect(analysisInputSchema.parse({ kind: 'selection', text })).toEqual({
    kind: 'selection',
    text,
  });
  expect(analysisInputSchema.safeParse({ kind: 'selection', text: '  \n ' }).success).toBe(false);
  expect(
    analysisInputSchema.safeParse({ kind: 'selection', text: 'x'.repeat(maxSelectionChars + 1) })
      .success,
  ).toBe(false);
});
it('bounds individual images and aggregate attachment count', () => {
  const image = { mimeType: 'image/jpeg', data: 'AAAA'.repeat(maxAttachmentBytes / 3) };
  const batch = (count: number) => ({ kind: 'screenshots', images: Array(count).fill(image) });
  expect(analysisInputSchema.safeParse(batch(maxAttachments)).success).toBe(true);
  expect(analysisInputSchema.safeParse(batch(maxAttachments + 1)).success).toBe(false);
  expect(
    analysisInputSchema.safeParse({
      kind: 'screenshots',
      images: [{ ...image, data: image.data + 'AA==' }],
    }).success,
  ).toBe(false);
});
