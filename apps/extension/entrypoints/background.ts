import type { VisualFrame } from '@shadow-mind/shared';
import { allowedTab, meetingPlatform } from '../capture/tab-capture';
import { normalizeVisibleFrame } from '../capture/visible-frame';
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
      'Operation unavailable. Open an approved tab and check the connection and permissions.',
  });
  let pendingCapture: { id: string; tabId: number | null } | null = null;
  let pendingConnection: object | null = null;
  type ImageIntent = {
    id: string;
    owner?: string | undefined;
    meeting: MeetingDocument;
    windowId: number;
    activation: string;
    frame?: VisualFrame;
    sharing?: boolean;
    timer?: ReturnType<typeof setTimeout>;
  };
  let pendingImage: ImageIntent | null = null;
  let capturingImage = false;
  let speechIndicator = false;
  let badgeUpdate = Promise.resolve();
  function updateBadge() {
    const next = badgeUpdate
      .catch(() => {})
      .then(() =>
        chrome.action.setBadgeText({ text: capturingImage ? 'IMG' : speechIndicator ? 'ON' : '' }),
      );
    badgeUpdate = next;
    return next;
  }
  function discardImage(intent = pendingImage) {
    if (!intent || pendingImage !== intent) return;
    clearTimeout(intent.timer);
    pendingImage = null;
  }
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
    return { id: tab.id, url: tab.url, windowId: tab.windowId };
  }
  async function identifyDocument(tabId: number, url: string): Promise<MeetingDocument> {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => location.href,
    });
    if (!frame?.documentId || frame.result !== url) throw new Error('Meeting changed');
    return { tabId, url, documentId: frame.documentId };
  }
  async function handle(command: PopupCommand, owner?: string): Promise<Reply> {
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
    if (
      command.type === 'end' ||
      (command.type === 'pause' && !command.speechOnly && !command.sourceChange) ||
      (command.type === 'vision' && !command.enabled)
    )
      discardImage();
    if (command.type === 'pause' || command.type === 'end') {
      pendingCapture = null;
      pendingConnection = null;
    }
    if (command.type === 'inspect-meeting') {
      const { id, url } = await activeTab();
      const current = await workerCommand({ type: 'status' });
      return current.ok
        ? {
            ...current,
            meeting: await identifyDocument(id, url),
            captionsAvailable: !!meetingPlatform(url),
          }
        : current;
    }
    if (command.type === 'begin') return capture(command);
    if (command.type === 'preview-image') return previewImage(command, owner);
    if (command.type === 'share-image' || command.type === 'discard-image') {
      const intent = pendingImage;
      if (!intent || intent.id !== command.previewId || intent.owner !== owner) return fail();
      if (command.type === 'discard-image') {
        discardImage(intent);
        return workerCommand({ type: 'status' });
      }
      if (!intent.frame || intent.sharing) return fail();
      intent.sharing = true;
      try {
        if (!(await sameDocument(intent))) return fail();
        return await workerCommand({
          type: 'submit-image',
          frame: intent.frame,
          meeting: intent.meeting,
          activation: intent.activation,
        });
      } finally {
        discardImage(intent);
      }
    }
    if (!(await hasOffscreen()))
      return command.type === 'status' ? { ok: true, status: initialStatus(enabled) } : fail();
    return workerCommand(command);
  }
  async function sameDocument(intent: ImageIntent): Promise<boolean> {
    const { tabId, url, documentId } = intent.meeting;
    const current = await activeTab();
    return (
      pendingImage === intent &&
      current.id === tabId &&
      current.url === url &&
      current.windowId === intent.windowId &&
      (await identifyDocument(tabId, url)).documentId === documentId &&
      pendingImage === intent
    );
  }

  async function previewImage(
    command: Extract<PopupCommand, { type: 'preview-image' }>,
    owner?: string,
  ): Promise<Reply> {
    if (!enabled || command.authorized !== true || capturingImage) return fail();
    discardImage();
    const tab = await activeTab();
    const status = await workerCommand({ type: 'status' });
    if (
      tab.id !== command.meeting.tabId ||
      tab.url !== command.meeting.url ||
      capturingImage ||
      !status.ok ||
      status.status.vision !== 'ready' ||
      !status.status.visionGrant
    )
      return fail();
    const intent: ImageIntent = {
      id: crypto.randomUUID(),
      owner,
      meeting: command.meeting,
      windowId: tab.windowId,
      activation: status.status.visionGrant,
    };
    pendingImage = intent;
    capturingImage = true;
    try {
      await updateBadge();
      if (!(await sameDocument(intent))) return fail();
      const screenshot = await chrome.tabs.captureVisibleTab(intent.windowId, {
        format: 'jpeg',
        quality: 90,
      });
      if (!(await sameDocument(intent))) return fail();
      const frame = await normalizeVisibleFrame(screenshot);
      if (!(await sameDocument(intent))) return fail();
      intent.frame = frame;
      intent.timer = setTimeout(() => discardImage(intent), 30_000);
      return { ...status, preview: { id: intent.id, url: 'data:image/jpeg;base64,' + frame.data } };
    } finally {
      if (!intent.frame) discardImage(intent);
      capturingImage = false;
      await updateBadge();
    }
  }
  async function capture(command: Extract<PopupCommand, { type: 'begin' }>): Promise<Reply> {
    if (!enabled || command.authorized !== true || pendingCapture) return fail();
    if (command.source === 'captions' && !meetingPlatform(command.meeting.url)) return fail();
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
      speechIndicator = message.capture === 'active' || message.captionsActive === true;
      if (pendingImage && message.visionGrant !== pendingImage.activation) discardImage();
      void Promise.all([
        updateBadge(),
        chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' }),
      ]).then(
        () => respond(true),
        () => respond(false),
      );
      return true;
    }
    if (message?.target !== 'worker' || sender.url !== chrome.runtime.getURL('popup.html'))
      return false;
    void handle(message.command as PopupCommand, sender.documentId).then(respond, () =>
      respond(fail()),
    );
    return true;
  });
  chrome.tabs.onActivated?.addListener(({ tabId, windowId }) => {
    if (pendingImage?.windowId === windowId && pendingImage.meeting.tabId !== tabId) discardImage();
  });
  async function tabGone(id: number) {
    if (pendingImage?.meeting.tabId === id) discardImage();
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
