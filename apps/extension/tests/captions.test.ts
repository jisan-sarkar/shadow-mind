import { describe, expect, it, vi } from 'vitest';
import { LIMITS } from '@shadow-mind/shared';
import { normalizeCaption } from '../captions/caption-adapter';
import { readSelectedCaption } from '../captions/selected-caption';
import { CaptionUpdates } from '../captions/visible-captions';

describe('selected visible caption', () => {
  it('uses a stable utterance ID for progressive text and finalizes it once', () => {
    const updates = new CaptionUpdates();
    const [first] = updates.update([{ key: 1, text: 'What is' }], 0);
    const [next] = updates.update([{ key: 1, text: 'What is a cache?' }], 300);
    expect(next).toMatchObject({ utteranceId: first?.utteranceId, final: false });
    expect(updates.update([{ key: 1, text: 'What is a cache?' }], 600)).toEqual([]);
    expect(updates.update([{ key: 1, text: 'What is a cache?' }], 1200)).toEqual([
      { ...next, final: true },
    ]);
    expect(updates.update([{ key: 1, text: 'What is a cache?' }], 1500)).toEqual([]);
  });
  it('tracks simultaneous caption lines and revises text under the same ID', () => {
    const updates = new CaptionUpdates();
    const first = updates.update(
      [
        { key: 1, text: 'Cache coats' },
        { key: 2, text: 'Queue depth' },
      ],
      0,
    );
    const update = updates.update(
      [
        { key: 1, text: 'Cache costs' },
        { key: 2, text: 'Queue depth' },
      ],
      300,
    );
    expect(update).toEqual([{ ...first[0], text: 'Cache costs' }]);
    expect(updates.update([{ key: 1, text: 'Cache costs' }], 1200)).toEqual([
      { ...first[1], final: true },
      { ...update[0], final: true },
    ]);
  });
  it('normalizes whitespace', () => {
    expect(normalizeCaption('  test\n caption  ')).toBe('test caption');
  });
  it('rejects blank input', () => {
    expect(normalizeCaption(' \n ')).toBeNull();
  });
  it('rejects oversized input instead of silently truncating', () => {
    expect(normalizeCaption('a'.repeat(LIMITS.maxTextChars + 1))).toBeNull();
  });
  it('does not read the selection after navigation to a different meeting URL', async () => {
    const expected = 'https://app.zoom.us/wc/12345678901/join';
    const documentId = 'approved-document';
    let returnedDocumentId = documentId;
    class SelectionElement {
      closest() {
        return null;
      }
      querySelectorAll() {
        return [];
      }
    }
    const element = new SelectionElement();
    const getSelection = vi.fn(() => ({
      isCollapsed: false,
      anchorNode: element,
      focusNode: element,
      rangeCount: 1,
      getRangeAt: () => ({ commonAncestorContainer: element }),
      toString: () => '  What is a cache?  ',
    }));
    const location = { href: 'https://app.zoom.us/wc/98765432101/join' };
    const executeScript = vi.fn(
      async ({
        func,
        args,
        target,
      }: {
        func: (url: string, limit: number) => string;
        args: [string, number];
        target: { tabId: number; documentIds: string[] };
      }) => {
        expect(target).toEqual({ tabId: 5, documentIds: [documentId] });
        return [{ result: func(...args), documentId: returnedDocumentId }];
      },
    );
    vi.stubGlobal('Element', SelectionElement);
    vi.stubGlobal('location', location);
    vi.stubGlobal('window', { getSelection });
    vi.stubGlobal('chrome', { scripting: { executeScript } });
    try {
      await expect(readSelectedCaption(5, expected)).resolves.toBeNull();
      expect(executeScript).not.toHaveBeenCalled();
      await expect(readSelectedCaption(5, expected, documentId)).resolves.toBeNull();
      expect(getSelection).not.toHaveBeenCalled();
      location.href = expected;
      await expect(readSelectedCaption(5, expected, documentId)).resolves.toBe('What is a cache?');
      expect(getSelection).toHaveBeenCalledOnce();
      returnedDocumentId = 'replacement-document';
      await expect(readSelectedCaption(5, expected, documentId)).resolves.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
