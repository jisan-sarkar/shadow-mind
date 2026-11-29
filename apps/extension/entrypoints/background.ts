import { allowedTab } from '../capture/tab-capture';
import { readSelectedCaption } from '../captions/google-meet';
import { ensureOffscreen, hasOffscreen } from '../lib/offscreen';
import { workerCommand } from '../lib/messaging';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus, mayCapture } from '../session/session-state';

export default defineBackground(() => {
  const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
  const fail = (): Reply => ({
    ok: false,
    message: 'Operation unavailable. Open an authorized Google Meet tab and check the connection.',
  });
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id === undefined || !allowedTab(tab.url) || tab.incognito)
      throw new Error('Unsupported tab');
    return tab.id;
  }
  async function handle(command: PopupCommand): Promise<Reply> {
    if (command.type === 'create') {
      if (command.authorized !== true) return fail();
      const tabId = await activeTab();
      await ensureOffscreen();
      return workerCommand({ type: 'create', tabId });
    }
    if (!(await hasOffscreen()))
      return command.type === 'status' ? { ok: true, status: initialStatus(enabled) } : fail();
    switch (command.type) {
      case 'status':
      case 'pause':
      case 'end':
      case 'reconnect':
        return workerCommand(command);
      case 'start':
      case 'frame':
      case 'caption': {
        const tabId = await activeTab();
        const current = await workerCommand({ type: 'status' });
        if (
          !current.ok ||
          !mayCapture(current.status, Date.now()) ||
          current.status.tabId !== tabId ||
          current.status.capture === 'active'
        )
          return fail();
        if (command.type === 'caption') {
          const text = await readSelectedCaption(tabId);
          if (!text || (await activeTab()) !== tabId) return fail();
          return workerCommand({ type: 'caption', tabId, text });
        }
        // Native user invocation and activeTab restrictions remain in force.
        const streamId = await new Promise<string>((resolve, reject) => {
          chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
            if (chrome.runtime.lastError || !id) {
              reject(new Error('Tab capture unavailable'));
              return;
            }
            resolve(id);
          });
        });
        if (!streamId || (await activeTab()) !== tabId) return fail();
        return workerCommand({ type: command.type, tabId, streamId });
      }
      default:
        return fail();
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return false;
    if (
      message?.target === 'worker-status' &&
      sender.url === chrome.runtime.getURL('offscreen.html')
    ) {
      const active = message.capture === 'active';
      void chrome.action.setBadgeText({ text: active ? 'ON' : '' });
      void chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' });
      respond(true);
      return false;
    }
    if (message?.target !== 'worker' || sender.url !== chrome.runtime.getURL('popup.html'))
      return false;
    void handle(message.command as PopupCommand).then(respond, () => respond(fail()));
    return true;
  });
  async function tabGone(id: number) {
    if (!(await hasOffscreen())) return;
    const result = await workerCommand({ type: 'status' });
    if (result.ok && result.status.tabId === id) await workerCommand({ type: 'end' });
  }
  chrome.tabs.onRemoved.addListener((id) => {
    void tabGone(id).catch(() => {});
  });
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.url !== undefined || change.status === 'loading') void tabGone(id).catch(() => {});
  });
  chrome.tabCapture.onStatusChanged.addListener((info) => {
    if (info.status === 'error') void tabGone(info.tabId).catch(() => {});
  });
});
