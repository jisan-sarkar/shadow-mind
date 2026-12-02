import { SessionManager } from '../../session/session-manager';
import type { WorkerCommand, Reply } from '../../lib/messaging';

// Explicit integration flag; default off while backend rejects media events.
const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
const manager = new SessionManager(enabled, (status) => {
  void chrome.runtime
    .sendMessage({ target: 'worker-status', capture: status.capture })
    .then((shown) => {
      if (shown !== true) throw new Error('Capture badge unavailable');
    })
    .catch(() => {
      if (status.capture === 'active') manager.dispose();
    });
});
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
      'pause',
      'end',
      'reconnect',
      'tab-gone',
    ].includes(command.type)
  )
    return false;
  void manager.execute(command).then(
    (status) => respond({ ok: true, status }),
    () => respond({ ok: false, message: 'Operation failed. Check session and permissions.' }),
  );
  return true;
});
window.addEventListener('pagehide', () => manager.dispose());
