import type { ProviderIssue } from '@shadow-mind/shared';
import type { CaptureSource, VisualFrame } from '@shadow-mind/shared';
import type { SessionStatus } from '../session/session-state';
type Simple<K extends string> = { [P in K]: { type: P } }[K];
export type MeetingDocument = { tabId: number; url: string; documentId: string };
type StartSource = Extract<CaptureSource, 'captions' | 'tab_audio' | 'selection' | 'frame'>;
export type PopupCommand =
  | Simple<'status' | 'connect' | 'end' | 'reconnect' | 'renew' | 'inspect-meeting'>
  | { type: 'pause'; sourceChange?: true; speechOnly?: true }
  | { type: 'begin'; meeting: MeetingDocument; source: StartSource; authorized: true }
  | { type: 'vision'; enabled: boolean }
  | { type: 'preview-image'; meeting: MeetingDocument; authorized: true }
  | { type: 'share-image'; previewId: string }
  | { type: 'discard-image'; previewId: string }
  | { type: 'profile'; text: string | null };
export type WorkerCommand =
  | Simple<'status' | 'end' | 'reconnect' | 'renew'>
  | { type: 'pause'; sourceChange?: true; speechOnly?: true }
  | Simple<'create'>
  | { type: 'tab-gone'; tabId: number }
  | { type: 'vision'; enabled: boolean }
  | { type: 'submit-image'; frame: VisualFrame; meeting: MeetingDocument; activation: string }
  | { type: 'profile'; text: string | null }
  | ({ type: 'prepare-capture'; intentId: string } & MeetingDocument)
  | ({ tabId: number; intentId: string } & CaptureCommand);
type CaptureCommand =
  | { type: 'start'; streamId: string }
  | { type: 'start-captions' }
  | { type: 'frame'; streamId: string }
  | { type: 'caption'; text: string };
export type Reply =
  | {
      ok: true;
      status: SessionStatus;
      meeting?: MeetingDocument;
      captionsAvailable?: boolean;
      preview?: { id: string; url: string };
    }
  | { ok: false; message: string; providerIssue?: ProviderIssue };
export async function popupCommand(command: PopupCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'worker', command })) as Reply;
}
export async function workerCommand(command: WorkerCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'offscreen', command })) as Reply;
}
