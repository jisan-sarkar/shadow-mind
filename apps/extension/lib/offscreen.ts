const PATH = 'offscreen.html';
let creating: Promise<void> | null = null;
export async function hasOffscreen(): Promise<boolean> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [chrome.runtime.getURL(PATH)],
  });
  return contexts.length > 0;
}
export async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!creating)
    creating = chrome.offscreen.createDocument({
      url: PATH,
      reasons: [chrome.offscreen.Reason.USER_MEDIA],
      justification:
        'Process explicitly authorized tab media and release it when paused or disconnected.',
    });
  try {
    await creating;
  } finally {
    creating = null;
  }
}
