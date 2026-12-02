import type { SessionStatus } from '../session/session-state';
type Simple<K extends string> = { [P in K]: { type: P } }[K];
export type PopupCommand =
  | Simple<'status' | 'pause' | 'end' | 'reconnect' | 'start' | 'frame' | 'caption'>
  | { type: 'create'; authorized: boolean };
export type WorkerCommand =
  | Simple<'status' | 'pause' | 'end' | 'reconnect'>
  | { type: 'create'; tabId: number }
  | { type: 'tab-gone'; tabId: number }
  | { type: 'prepare-capture'; intentId: string }
  | ({ tabId: number; intentId: string } & CaptureCommand);
type CaptureCommand =
  | { type: 'start'; streamId: string }
  | { type: 'frame'; streamId: string }
  | { type: 'caption'; text: string };
export type Reply = { ok: true; status: SessionStatus } | { ok: false; message: string };
export async function popupCommand(command: PopupCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'worker', command })) as Reply;
}
export async function workerCommand(command: WorkerCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'offscreen', command })) as Reply;
}
