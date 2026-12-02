import { allowedTab } from '../capture/tab-capture';
import { readSelectedCaption } from '../captions/google-meet';
import { ensureOffscreen, hasOffscreen } from '../lib/offscreen';
import { workerCommand } from '../lib/messaging';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

export default defineBackground(() => {
  const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
  const fail = (): Reply => ({
    ok: false,
    message: 'Operation unavailable. Open an authorized Google Meet tab and check the connection.',
  });
  let pendingCapture: { id: string; tabId: number | null } | null = null;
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
    if (command.type === 'pause' || command.type === 'end') pendingCapture = null;
    if (command.type === 'start' || command.type === 'frame' || command.type === 'caption')
      return capture(command.type);
    if (!(await hasOffscreen()))
      return command.type === 'status' ? { ok: true, status: initialStatus(enabled) } : fail();
    return workerCommand(command);
  }
  async function capture(type: 'start' | 'frame' | 'caption'): Promise<Reply> {
    if (pendingCapture) return fail();
    const intent = { id: crypto.randomUUID(), tabId: null as number | null };
    pendingCapture = intent;
    try {
      // Reserve with the session before asking Chrome for a native permission result.
      const prepared = await workerCommand({ type: 'prepare-capture', intentId: intent.id });
      if (!prepared.ok || pendingCapture !== intent) return fail();
      intent.tabId = prepared.status.tabId;
      const tabId = await activeTab();
      if (pendingCapture !== intent || tabId !== intent.tabId) return fail();
      if (type === 'caption') {
        const text = await readSelectedCaption(tabId);
        if (!text || (await activeTab()) !== tabId || pendingCapture !== intent) return fail();
        return await workerCommand({ type, tabId, intentId: intent.id, text });
      }
      // Native user invocation and activeTab restrictions remain in force.
      const streamId = await new Promise<string>((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
          if (chrome.runtime.lastError || !id) reject(new Error('Tab capture unavailable'));
          else resolve(id);
        });
      });
      if ((await activeTab()) !== tabId || pendingCapture !== intent) return fail();
      return await workerCommand({ type, tabId, intentId: intent.id, streamId });
    } finally {
      if (pendingCapture === intent) pendingCapture = null;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return false;
    if (
      message?.target === 'worker-status' &&
      sender.url === chrome.runtime.getURL('offscreen.html')
    ) {
      const active = message.capture === 'active';
      void Promise.all([
        chrome.action.setBadgeText({ text: active ? 'ON' : '' }),
        chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' }),
      ]).then(
        () => respond(true),
        () => respond(false),
      );
      return true;
    }
    if (message?.target !== 'worker' || sender.url !== chrome.runtime.getURL('popup.html'))
      return false;
    void handle(message.command as PopupCommand).then(respond, () => respond(fail()));
    return true;
  });
  async function tabGone(id: number) {
    if (pendingCapture && (pendingCapture.tabId === null || pendingCapture.tabId === id))
      pendingCapture = null;
    if (await hasOffscreen()) await workerCommand({ type: 'tab-gone', tabId: id });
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
