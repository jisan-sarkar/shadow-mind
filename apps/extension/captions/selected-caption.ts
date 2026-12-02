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
