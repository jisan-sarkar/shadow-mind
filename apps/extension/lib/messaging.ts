import type {
  AskAction,
  LiveControlAction,
  LiveControls,
  LiveSnapshot,
  ProviderIssue,
} from '@shadow-mind/shared';
import type { Appearance, CaptureSource, VisualFrame } from '@shadow-mind/shared';
import type { AnswerNode } from '@shadow-mind/shared/answer-markdown';
import type { SessionStatus } from '../session/session-state';
type Simple<K extends string> = { [P in K]: { type: P } }[K];
export type SessionFeed = { session: string | undefined; live: LiveSnapshot | null };
export type KnowledgeSelection = { credential: string; profileId: string | null };
export type LiveInputs = { audio: boolean; vision: boolean };
export type OverlayRender = {
  visible: boolean;
  // Session identity is used only inside the approved document's isolated world.
  session?: string | undefined;
  live: LiveSnapshot | null;
  audio: boolean;
  vision: boolean;
  controls?: LiveControls;
  capturing: boolean;
  analyzing?: boolean;
  notice: string;
  shortcut?: string;
  appearance?: Appearance;
  overlayReset?: string | undefined;
  overlayGeometry?: { x: number; y: number; width: number } | undefined;
  formattedAnswers?: Record<string, AnswerNode[]>;
  sourceLabels?: Record<string, string>;
  askFocus?: number;
  askDraft?: string;
  askSelection?: boolean;
  askAttachments?: Attachment[];
  analysisAllowed?: boolean;
  captureAvailable?: boolean;
};
export type MeetingDocument = { tabId: number; url: string; documentId: string };
type StartSource = Extract<CaptureSource, 'captions' | 'tab_audio' | 'selection' | 'frame'>;
export type Attachment = { id: string; thumbnail: string };
export type AnalysisCommand =
  | { type: 'resume-prompt'; visible: boolean }
  | { type: 'allow-analysis'; authorized: boolean; session?: string | undefined }
  | { type: 'attachment-preview'; id: string }
  | { type: 'attachment-remove'; id?: string }
  | { type: 'attachment-submit'; instruction?: string };
type AskCommand =
  | {
      type: 'ask';
      action: AskAction;
      meeting?: MeetingDocument;
      session?: string;
      requirePopupAuthorization?: true;
    }
  | { type: 'allow-popup-ask'; session: string; authorized: boolean }
  | { type: 'forget-live-authorization'; session: string; input?: 'audio' | 'vision' }
  | { type: 'ask-draft'; draft: string; session: string }
  | { type: 'dismiss-question'; session: string; candidateId: string }
  | { type: 'ask-focus' }
  | { type: 'clear-selection' };
export type PopupCommand =
  | AnalysisCommand
  | AskCommand
  | { type: 'analyze-visible'; attachment?: true; meeting?: MeetingDocument; session?: string }
  | { type: 'analyze-selection'; attachment?: true }
  | Simple<'status' | 'end' | 'renew' | 'inspect-meeting' | 'inspect-overlay' | 'feed' | 'hide-overlay'>
  | { type: 'inspect-live' }
  | { type: 'open-workspace' }
  | { type: 'connect'; profileId?: string | null }
  | { type: 'knowledge-profile'; profileId: string | null }
  | { type: 'pause'; sourceChange?: true; speechOnly?: true }
  | { type: 'begin'; meeting: MeetingDocument; source: StartSource; authorized: true }
  | { type: 'control'; action: LiveControlAction }
  | { type: 'open-companion' }
  | { type: 'enable-overlay'; meeting: MeetingDocument }
  | {
      type: 'authorize-live';
      meeting: MeetingDocument;
      authorized: true;
      input: 'audio' | 'vision' | 'resume';
      session?: string;
      reuseAuthorization?: true;
    }
  | { type: 'capture-answer' }
  | { type: 'vision'; enabled: boolean }
  | { type: 'preview-image'; meeting: MeetingDocument; authorized: true }
  | { type: 'share-image'; previewId: string }
  | { type: 'discard-image'; previewId: string }
  | { type: 'profile'; text: string | null };
export type WorkerCommand =
  | AnalysisCommand
  | AskCommand
  | { type: 'analysis-image'; frame: VisualFrame; thumbnail?: string; session: string }
  | { type: 'analysis-selection'; text: string; session: string; attachment?: true }
  | { type: 'ask-shortcut'; operation: 'generate' | 'stop' | 'regenerate'; session: string }
  | { type: 'analysis-notice'; message: string }
  | { type: 'toggle-overlay'; meeting: MeetingDocument }
  | Simple<'status' | 'validate' | 'end' | 'renew' | 'refresh-overlay' | 'feed' | 'hide-overlay'>
  | { type: 'pause'; sourceChange?: true; speechOnly?: true }
  | { type: 'create'; knowledge?: KnowledgeSelection; archiveCredential?: string }
  | ({ type: 'knowledge-profile' } & KnowledgeSelection)
  | { type: 'tab-gone'; tabId: number }
  | { type: 'control'; action: LiveControlAction }
  | { type: 'open-companion' }
  | { type: 'open-workspace' }
  | { type: 'overlay-ready'; meeting: MeetingDocument; select?: true }
  | {
      type: 'overlay-action';
      meeting: MeetingDocument;
      session: string;
      action:
        | 'capture'
        | 'close'
        | 'open-popup'
        | 'save-geometry'
        | 'end-session'
        | 'clear-selection'
        | { type: 'ask-draft'; draft: string }
        | { type: 'remove-ask-attachment'; id: string }
        | LiveControlAction;
    }
  | { type: 'capture-answer' }
  | {
      type: 'prepare-live';
      meeting: MeetingDocument;
      intentId: string;
      input: 'audio' | 'vision';
      session?: string;
      reuseAuthorization?: true;
    }
  | { type: 'start-live'; meeting: MeetingDocument; intentId: string; streamId: string }
  | { type: 'cancel-live'; intentId: string }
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
      inputs?: LiveInputs;
      live?: LiveSnapshot | null;
      shortcut?: string;
      analysisId?: string;
      transcript?: string;
      preview?: { id: string; url: string };
    }
  | { ok: false; message: string; providerIssue?: ProviderIssue };
export async function popupCommand(command: PopupCommand): Promise<Reply> {
  const response = chrome.runtime.sendMessage({ target: 'worker', command }) as Promise<Reply>;
  if (command.type !== 'status' && command.type !== 'feed') return response;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      response,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Extension status timed out')), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function workerCommand(command: WorkerCommand): Promise<Reply> {
  return (await chrome.runtime.sendMessage({ target: 'offscreen', command })) as Reply;
}
