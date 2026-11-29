import { normalizeCaption } from './caption-adapter';
// Explicit selection only; no continuous observation or access to hidden captions.
export async function readSelectedCaption(tabId: number): Promise<string | null> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: () =>
      location.origin === 'https://meet.google.com'
        ? (window.getSelection()?.toString() ?? '')
        : '',
  });
  const text: unknown = results[0]?.result;
  return typeof text === 'string' ? normalizeCaption(text) : null;
}
