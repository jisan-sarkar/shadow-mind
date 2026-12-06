import type { Attachment, MeetingDocument } from '../lib/messaging';
import type { CaptureSource, LiveControls, ViewerMode, ProviderIssue } from '@shadow-mind/shared';

export type SessionStatus = {
  phase: 'idle' | 'connecting' | 'ready' | 'ending';
  outcome?: 'failed' | 'ended' | 'cancelled' | 'expired' | 'cleanup-unconfirmed';
  capture: 'idle' | 'active' | 'paused';
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  invitationCode?: string;
  viewerPaired: boolean;
  viewerMode?: ViewerMode | undefined;
  expiresAt: number | null;
  tabId: number | null;
  mediaEnabled: boolean;
  session?: string | undefined;
  analysisAllowed?: boolean | undefined;
  analysisPending?: boolean | undefined;
  askFocus?: number;
  popupAskAuthorized?: boolean;
  liveGrants?: Partial<Record<'audio' | 'vision', MeetingDocument>>;
  workspaceReady?: boolean;
  askDraft?: string | undefined;
  askSelection?: string | undefined;
  resumePrompt?: boolean | undefined;
  attachments?: Attachment[] | undefined;

  liveArmed?: boolean;
  controls?: LiveControls | undefined;
  overlayReady?: boolean | undefined;
  takingScreenshot?: boolean | undefined;
  visionGrant?: string | undefined;
  vision?: 'off' | 'ready' | 'processing';
  profileAttached?: boolean;
  captionsActive?: boolean;
  source?: CaptureSource;
  lastInput?: 'captions' | 'tab_audio';
  startedAt?: number;
  inputSince?: number | undefined;
  activityAt?: number | undefined;
  audioLevels?: number[];
  notice: string;
  providerIssue?: ProviderIssue | undefined;
};
export function initialStatus(mediaEnabled = false): SessionStatus {
  return {
    phase: 'idle',
    capture: 'idle',
    pairingCode: null,
    pairingExpiresAt: null,
    viewerPaired: false,
    expiresAt: null,
    tabId: null,
    mediaEnabled,
    notice: '',
  };
}
export function mayCapture(status: SessionStatus, now: number): boolean {
  return (
    status.mediaEnabled &&
    status.phase === 'ready' &&
    status.expiresAt !== null &&
    now < status.expiresAt &&
    status.tabId !== null
  );
}

// Reuse consent only for the exact document and input in the current session.
export function hasLiveGrant(status: SessionStatus, meeting: MeetingDocument, input: 'audio' | 'vision' | 'resume'): boolean {
  const matches = (kind: 'audio' | 'vision') => {
    const grant = status.liveGrants?.[kind];
    return Boolean(grant && grant.tabId === meeting.tabId && grant.documentId === meeting.documentId && grant.url === meeting.url);
  };
  if (status.phase !== 'ready' || !status.session) return false;
  if (input !== 'resume') return matches(input);
  const paused = status.controls?.paused;
  return Boolean(paused && (!paused.audio || matches('audio')) && (!paused.vision || matches('vision')));
}
