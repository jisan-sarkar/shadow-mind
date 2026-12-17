import { meetingPlatform } from '../capture/tab-capture';
import { normalizeCaption } from './caption-adapter';

const captionLines = {
  meet: '[role="region"][aria-label="Captions"] [dir="auto"]',
  zoom: '[aria-label="Live Transcript"] .live-transcription-subtitle__item, [aria-label="Captions"] .live-transcription-subtitle__item',
  teams: '[data-tid="closed-caption-v2-text"], [data-tid="closed-caption-text"]',
} as const;

export type CaptionLine = { key: number; text: string };

export async function readVisibleCaption(
  tabId: number,
  expectedUrl: string,
  documentId: string,
): Promise<CaptionLine[]> {
  const platform = meetingPlatform(expectedUrl);
  if (!platform) return [];
  const [result] = await chrome.scripting.executeScript({
    target: { tabId, documentIds: [documentId] },
    args: [expectedUrl, captionLines[platform]],
    func: (url, selector) => {
      if (location.href !== url) throw new Error('Meeting changed');
      const scope = globalThis as typeof globalThis & {
        shadowMindCaptionLines?: { ids: WeakMap<Element, number>; next: number };
      };
      const state = (scope.shadowMindCaptionLines ??= { ids: new WeakMap(), next: 0 });
      const lines = [...document.querySelectorAll<HTMLElement>(selector)];
      const visible = lines.filter((line) => {
        const rect = line.getBoundingClientRect();
        if (
          line.closest('[hidden], [aria-hidden="true"]') ||
          !line.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        )
          return false;
        let left = Math.max(rect.left, 0);
        let right = Math.min(rect.right, innerWidth);
        let top = Math.max(rect.top, 0);
        let bottom = Math.min(rect.bottom, innerHeight);
        for (let parent = line.parentElement; parent; parent = parent.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(parent);
          if (overflowX === 'visible' && overflowY === 'visible') continue;
          const clip = parent.getBoundingClientRect();
          if (overflowX !== 'visible') {
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
          }
          if (overflowY !== 'visible') {
            top = Math.max(top, clip.top);
            bottom = Math.min(bottom, clip.bottom);
          }
        }
        return right - left > 1 && bottom - top > 1;
      });
      return visible.slice(-12).map((line) => {
        let key = state.ids.get(line);
        if (key === undefined) {
          key = state.next++;
          state.ids.set(line, key);
        }
        return { key, text: line.innerText };
      });
    },
  });
  if (!result || !Array.isArray(result.result)) throw new Error('Meeting changed');
  return result.result.flatMap((line) => {
    const text = normalizeCaption(line.text);
    return text ? [{ key: line.key, text }] : [];
  });
}

type CaptionUpdate = { utteranceId: string; text: string; final: boolean };
type CaptionEntry = CaptionUpdate & { changedAt: number };

export class CaptionUpdates {
  #lines = new Map<number, CaptionEntry>();

  update(lines: readonly CaptionLine[], now: number): CaptionUpdate[] {
    const updates: CaptionUpdate[] = [];
    const visible = new Set(lines.map(({ key }) => key));
    const emit = ({ utteranceId, text, final }: CaptionEntry) => {
      updates.push({ utteranceId, text, final });
    };
    for (const [key, entry] of this.#lines) {
      if (visible.has(key)) continue;
      if (!entry.final) emit({ ...entry, final: true });
      this.#lines.delete(key);
    }
    for (const { key, text } of lines) {
      const current = this.#lines.get(key);
      if (current && text === current.text) {
        if (!current.final && now - current.changedAt >= 900) {
          current.final = true;
          emit(current);
        }
        continue;
      }
      // A platform can rewrite words in place while the row is still interim.
      const entry = {
        utteranceId: current && !current.final ? current.utteranceId : crypto.randomUUID(),
        text,
        changedAt: now,
        final: false,
      };
      this.#lines.set(key, entry);
      emit(entry);
    }
    return updates;
  }
}
