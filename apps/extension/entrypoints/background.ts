import { allowedTab } from '../capture/tab-capture';
import { readSelectedCaption } from '../captions/selected-caption';
import { readVisibleCaption } from '../captions/visible-captions';
import { ensureOffscreen, hasOffscreen } from '../lib/offscreen';
import { workerCommand } from '../lib/messaging';
import type { MeetingDocument, PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

export default defineBackground(() => {
  const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
  const fail = (): Reply => ({
    ok: false,
    message:
      'Operation unavailable. Open an authorized Google Meet, Zoom Web App, or Microsoft Teams meeting and check the connection.',
  });
  let pendingCapture: { id: string; tabId: number | null } | null = null;
  let pendingConnection: object | null = null;
  async function activeTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (
      tab?.id === undefined ||
      !tab.url ||
      !allowedTab(tab.url) ||
      tab.incognito ||
      tab.status === 'loading'
    )
      throw new Error('Unsupported tab');
    return { id: tab.id, url: tab.url };
  }
  async function identifyDocument(tabId: number, url: string): Promise<MeetingDocument> {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => location.href,
    });
    if (!frame?.documentId || frame.result !== url) throw new Error('Meeting changed');
    return { tabId, url, documentId: frame.documentId };
  }
  async function handle(command: PopupCommand): Promise<Reply> {
    if (command.type === 'connect') {
      if (pendingConnection) return fail();
      const attempt = {};
      pendingConnection = attempt;
      try {
        await ensureOffscreen();
        return pendingConnection === attempt ? await workerCommand({ type: 'create' }) : fail();
      } finally {
        if (pendingConnection === attempt) pendingConnection = null;
      }
    }
    if (command.type === 'pause' || command.type === 'end') {
      pendingCapture = null;
      pendingConnection = null;
    }
    if (command.type === 'inspect-meeting') {
      const { id, url } = await activeTab();
      const current = await workerCommand({ type: 'status' });
      return current.ok ? { ...current, meeting: await identifyDocument(id, url) } : current;
    }
    if (command.type === 'begin') return capture(command);
    if (!(await hasOffscreen()))
      return command.type === 'status' ? { ok: true, status: initialStatus(enabled) } : fail();
    return workerCommand(command);
  }
  async function capture(command: Extract<PopupCommand, { type: 'begin' }>): Promise<Reply> {
    if (!enabled || command.authorized !== true || pendingCapture) return fail();
    const { source, meeting } = command;
    const { tabId, url, documentId } = meeting;
    const intent = { id: crypto.randomUUID(), tabId };
    pendingCapture = intent;
    try {
      async function sameTab() {
        const current = await activeTab();
        if (current.id !== tabId || current.url !== url || pendingCapture !== intent) return false;
        const document = await identifyDocument(tabId, url);
        return document.documentId === documentId && pendingCapture === intent;
      }
      if (!(await sameTab())) return fail();
      const prepared = await workerCommand({
        type: 'prepare-capture',
        intentId: intent.id,
        ...meeting,
      });
      if (!prepared.ok || pendingCapture !== intent) return fail();
      if (source === 'captions')
        return await workerCommand({ type: 'start-captions', tabId, intentId: intent.id });
      if (source === 'selection') {
        const text = await readSelectedCaption(tabId, url, documentId);
        if (!text || !(await sameTab())) return fail();
        return await workerCommand({ type: 'caption', tabId, intentId: intent.id, text });
      }
      // Native user invocation and activeTab restrictions remain in force.
      const streamId = await new Promise<string>((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
          if (chrome.runtime.lastError || !id) reject(new Error('Tab capture unavailable'));
          else resolve(id);
        });
      });
      if (!(await sameTab())) return fail();
      return await workerCommand({
        type: source === 'frame' ? 'frame' : 'start',
        tabId,
        intentId: intent.id,
        streamId,
      });
    } finally {
      if (pendingCapture === intent) pendingCapture = null;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return false;
    if (
      (message?.target === 'read-visible-caption' || message?.target === 'confirm-meeting') &&
      sender.url === chrome.runtime.getURL('offscreen.html') &&
      Number.isInteger(message.tabId) &&
      typeof message.url === 'string' &&
      typeof message.documentId === 'string' &&
      allowedTab(message.url)
    ) {
      void chrome.tabs
        .get(message.tabId)
        .then(async (tab) => {
          if (tab.incognito || tab.status === 'loading' || tab.url !== message.url)
            throw new Error('Meeting changed');
          if (message.target === 'confirm-meeting') {
            const document = await identifyDocument(message.tabId, message.url);
            respond({ ok: document.documentId === message.documentId });
            return;
          }
          const lines = await readVisibleCaption(message.tabId, message.url, message.documentId);
          respond({ ok: true, lines });
        })
        .catch(() => respond({ ok: false }));
      return true;
    }
    if (
      message?.target === 'worker-status' &&
      sender.url === chrome.runtime.getURL('offscreen.html')
    ) {
      const active = message.capture === 'active' || message.captionsActive === true;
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
    await workerCommand({ type: 'tab-gone', tabId: id });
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
