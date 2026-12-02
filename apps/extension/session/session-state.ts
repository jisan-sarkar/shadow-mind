export type SessionStatus = {
  phase: 'idle' | 'connecting' | 'ready' | 'disconnected';
  capture: 'idle' | 'active' | 'paused';
  pairingCode: string | null;
  pairingExpiresAt: number | null;
  viewerPaired: boolean;
  expiresAt: number | null;
  tabId: number | null;
  mediaEnabled: boolean;
  notice: string;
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
