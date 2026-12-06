import { LIMITS } from '@shadow-mind/shared';
import { normalizeCaption } from './caption-adapter';
// Explicit selection only; no continuous observation or access to hidden captions.
export async function readSelectedCaption(
  tabId: number,
  expectedUrl: string,
  documentId?: string,
): Promise<string | null> {
  if (!documentId) return null;
  const text = await readSelection(tabId, documentId, expectedUrl, LIMITS.maxTextChars);
  return text.length <= LIMITS.maxTextChars ? normalizeCaption(text) : null;
}

export async function readSelection(tabId: number, documentId: string, url: string, limit: number) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    args: [url, limit],
    func: (expectedUrl, maxChars) => {
      if (location.href !== expectedUrl) return '';
      // Exclude editable fields, including password controls.
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return '';
      const editable = 'input,textarea,[contenteditable]';
      const endpoints = [selection.anchorNode, selection.focusNode];
      if (
        endpoints.some((node) =>
          (node instanceof Element ? node : node?.parentElement)?.closest(editable),
        )
      )
        return '';
      // Reject ranges crossing an editable subtree, not merely selections starting in one.
      for (let index = 0; index < selection.rangeCount; index++) {
        const range = selection.getRangeAt(index);
        const common = range.commonAncestorContainer;
        const parent = common instanceof Element ? common : common.parentElement;
        if (
          parent &&
          (parent.closest(editable) ||
            [...parent.querySelectorAll(editable)].some((element) => range.intersectsNode(element)))
        )
          return '';
      }
      const text = selection?.toString() ?? '';
      return text.slice(0, Number(maxChars) + 1);
    },
  });
  return result?.documentId === documentId && typeof result.result === 'string'
    ? result.result
    : '';
}
