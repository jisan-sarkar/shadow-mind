import { providerIssueMessage } from '@shadow-mind/shared';
import { RealtimeRequestError } from '../../lib/realtime-error';
import { SessionManager } from '../../session/session-manager';
import type { WorkerCommand, Reply } from '../../lib/messaging';

// Explicit integration flag; default off while backend rejects media events.
const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
const updates = new BroadcastChannel('shadow-mind-session');
let badgeKey = '';
let indicator: Promise<boolean> = Promise.resolve(true);
const manager = new SessionManager(
  enabled,
  (status) => {
    updates.postMessage(status);
    const active = status.capture === 'active';
    const key = `${active}:${status.visionGrant ?? ''}`;
    if (badgeKey === key) return indicator;
    badgeKey = key;
    indicator = chrome.runtime
      .sendMessage({
        target: 'worker-status',
        capture: status.capture,
        visionGrant: status.visionGrant,
      })
      .then((shown) => shown === true)
      .catch(() => false);
    return indicator;
  },
  async ({ tabId, url, documentId }) => {
    const result = await chrome.runtime.sendMessage({
      target: 'read-visible-caption',
      tabId,
      url,
      documentId,
    });
    if (!result?.ok) throw new Error('Caption access ended');
    if (!Array.isArray(result.lines)) throw new Error('Caption access ended');
    return result.lines;
  },
  async (meeting) => {
    const reply = await chrome.runtime.sendMessage({ target: 'confirm-meeting', ...meeting });
    return reply?.ok === true;
  },
);
chrome.runtime.onMessage.addListener((message, sender, respond: (reply: Reply) => void) => {
  if (
    sender.id !== chrome.runtime.id ||
    sender.tab ||
    (sender.url && sender.url !== chrome.runtime.getURL('background.js')) ||
    message?.target !== 'offscreen'
  )
    return false;
  const command = message.command as WorkerCommand;
  if (
    !command ||
    ![
      'status',
      'create',
      'prepare-capture',
      'start',
      'frame',
      'caption',
      'start-captions',
      'pause',
      'end',
      'reconnect',
      'renew',
      'tab-gone',
      'vision',
      'submit-image',
      'profile',
    ].includes(command.type)
  )
    return false;
  void manager.execute(command).then(
    (status) => respond({ ok: true, status }),
    (error: unknown) =>
      respond({
        ok: false,
        ...(error instanceof RealtimeRequestError && error.providerIssue
          ? {
              message: providerIssueMessage[error.providerIssue],
              providerIssue: error.providerIssue,
            }
          : {
              message:
                error instanceof Error &&
                [
                  'Vision is busy. Wait briefly and try again.',
                  'Vision could not start. Check the session connection and try again.',
                  'Vision is busy. Wait briefly and share the image again.',
                  'Vision could not accept the screenshot. Check the tab and try again.',
                ].includes(error.message)
                  ? error.message
                  : 'Could not start the action. Check the connection and permissions before trying again.',
            }),
      }),
  );
  return true;
});
window.addEventListener('pagehide', () => {
  manager.dispose();
  updates.close();
});
