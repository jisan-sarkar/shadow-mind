import type { CaptureSource, ViewerMode, ProviderIssue } from '@shadow-mind/shared';

export type SessionStatus = {
  phase: 'idle' | 'connecting' | 'ready' | 'disconnected';
  capture: 'idle' | 'active' | 'paused';
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  viewerPaired: boolean;
  viewerMode?: ViewerMode | undefined;
  expiresAt: number | null;
  tabId: number | null;
  mediaEnabled: boolean;
  liveArmed?: boolean;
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
  cleanupPending?: boolean;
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
