import { normalizeCaption } from './caption-adapter';
// Explicit selection only; no continuous observation or access to hidden captions.
export async function readSelectedCaption(
  tabId: number,
  expectedUrl: string,
  documentId?: string,
): Promise<string | null> {
  const results = await chrome.scripting.executeScript({
    target: documentId ? { tabId, documentIds: [documentId] } : { tabId },
    args: [expectedUrl],
    func: (url) => (location.href === url ? (window.getSelection()?.toString() ?? '') : ''),
  });
  const text: unknown = results[0]?.result;
  return typeof text === 'string' ? normalizeCaption(text) : null;
}

export async function readSelection(tabId: number, documentId: string, url: string, limit: number) {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    args: [url, limit],
    func: (expectedUrl, maxChars) => {
      if (location.href !== expectedUrl) return '';
      // Exclude editable fields, including password controls.
      const selection = window.getSelection();
      if (selection?.anchorNode?.parentElement?.closest('input,textarea,[contenteditable]'))
        return '';
      const text = selection?.toString() ?? '';
      return text.slice(0, Number(maxChars) + 1);
    },
  });
  return typeof result?.result === 'string' ? result.result : '';
}
