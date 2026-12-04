const storageKey = 'shadow-mind.screenshot-quality';
export const screenshotQualities = { compact: 0.64, balanced: 0.78, detailed: 0.89 } as const;
export type ScreenshotQuality = keyof typeof screenshotQualities;

export function parseScreenshotQuality(value: unknown): ScreenshotQuality {
  return typeof value === 'string' && Object.hasOwn(screenshotQualities, value)
    ? (value as ScreenshotQuality)
    : 'balanced';
}

export async function readScreenshotQuality(): Promise<ScreenshotQuality> {
  try {
    return parseScreenshotQuality((await chrome.storage.local.get(storageKey))[storageKey]);
  } catch {
    return 'balanced';
  }
}

export async function saveScreenshotQuality(value: ScreenshotQuality) {
  await chrome.storage.local.set({ [storageKey]: value });
}
