import type { CaptureSource } from '@shadow-mind/shared';
import type { SessionStatus } from '../session/session-state';
type Simple<K extends string> = { [P in K]: { type: P } }[K];
export type MeetingDocument = { tabId: number; url: string; documentId: string };
type StartSource = Extract<CaptureSource, 'captions' | 'tab_audio' | 'selection' | 'frame'>;
export type PopupCommand =
  | Simple<'status' | 'connect' | 'pause' | 'end' | 'reconnect' | 'renew' | 'inspect-meeting'>
  | { type: 'begin'; meeting: MeetingDocument; source: StartSource; authorized: true };
export type WorkerCommand =
  | Simple<'status' | 'pause' | 'end' | 'reconnect' | 'renew'>
  | Simple<'create'>
  | { type: 'tab-gone'; tabId: number }
  | ({ type: 'prepare-capture'; intentId: string } & MeetingDocument)
  | ({ tabId: number; intentId: string } & CaptureCommand);
type CaptureCommand =
  | { type: 'start'; streamId: string }
  | { type: 'start-captions' }
  | { type: 'frame'; streamId: string }
  | { type: 'caption'; text: string };
export type Reply =
  { ok: true; status: SessionStatus; meeting?: MeetingDocument } | { ok: false; message: string };
export async function popupCommand(command: PopupCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'worker', command })) as Reply;
}
export async function workerCommand(command: WorkerCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'offscreen', command })) as Reply;
}
