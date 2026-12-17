import {
  liveControlActionSchema,
  askActionSchema,
  idSchema,
  answerPreferencesSchema,
  answerPreferencesKey,
  defaultAnswerPreferences,
  maxAttachmentBytes,
  maxAttachments,
  maxAskText,
  maxSelectionChars,
  readAppearance,
} from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import {
  allowedOverlayTab,
  allowedTab,
  approvedSelectionPatterns,
  meetingPlatform,
} from '../capture/tab-capture';
import { meetingOverlayMask, renderMeetingOverlay } from '../capture/meeting-overlay';
import { LIVE_VIEWER_URL } from '../lib/api';
import { sessionInvitationUrl } from '../lib/session-invitation';
import { knowledgeCredential, readKnowledgeCatalog } from '../lib/knowledge';
import { readScreenshotQuality } from '../lib/capture-preferences';
import { normalizeVisibleFrame, screenshotThumbnail } from '../capture/visible-frame';
import { readSelectedCaption, readSelection } from '../captions/selected-caption';
import { readVisibleCaption } from '../captions/visible-captions';
import { ensureOffscreen, hasOffscreen } from '../lib/offscreen';
import { workerCommand } from '../lib/messaging';
import type { MeetingDocument, OverlayRender, PopupCommand, Reply } from '../lib/messaging';
import { overlayGeometryKey, overlayResetToken, readOverlayGeometry, themeKey } from '../lib/theme';
import { isShortcut, screenshotCommand } from '../lib/commands';
import type { Shortcut } from '../lib/commands';
import { hasLiveGrant, initialStatus } from '../session/session-state';

export default defineBackground(() => {
  const enabled = import.meta.env.VITE_ENABLE_MEDIA === 'true';
  const fail = (): Reply => ({
    ok: false,
    message:
      'Operation unavailable. Open an approved tab and check the connection and permissions.',
  });
  let pendingCapture: { id: string; tabId: number | null } | null = null;
  let pendingResume: object | null = null;
  let pendingConnection: { starting: boolean } | null = null;
  let pendingEnd: Promise<Reply> | null = null;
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
  let lastVisibleCapture = 0;
  let speechIndicator = false;
  let shortcutIndicator = false;
  let lifecycleTitle = 'No active session';
  let overlayWasOpen = false;
  let overlayClosed = false;
  let lastPresentation = '';
  let actionNotice = '';
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let indicatorRevision = 0;
  function setLifecycleTitle(status: {
    phase?: unknown;
    outcome?: unknown;
    capture?: unknown;
    source?: unknown;
    captionsActive?: unknown;
    paused?: unknown;
    visionGrant?: unknown;
    overlayReady?: unknown;
  }) {
    const previous = lifecycleTitle;
    const audio = status.capture === 'active';
    const captions = status.captionsActive === true || (audio && status.source === 'captions');
    const vision = Boolean(status.visionGrant);
    if (status.phase !== 'ready') {
      overlayWasOpen = false;
      overlayClosed = false;
    } else if (status.overlayReady === true) {
      overlayWasOpen = true;
      overlayClosed = false;
    } else if (status.overlayReady === false && overlayWasOpen) {
      overlayWasOpen = false;
      overlayClosed = true;
    }
    lifecycleTitle =
      status.phase === 'connecting'
        ? 'Connecting'
        : status.phase === 'ending'
          ? 'Ending session'
          : status.outcome === 'failed'
            ? 'Connection lost'
            : status.outcome === 'expired'
              ? 'Session expired'
              : status.outcome === 'ended'
                ? 'Session ended'
                : status.outcome === 'cleanup-unconfirmed'
                  ? 'Capture stopped · Cleanup unconfirmed'
                  : status.phase !== 'ready'
                    ? 'No active session'
                    : status.paused
                      ? 'Session paused'
                      : overlayClosed && (audio || captions || vision)
                        ? 'Overlay closed · Capture active'
                        : vision && (audio || captions)
                          ? 'Audio or captions and visual sampling authorized'
                          : captions
                            ? 'Visible captions active'
                            : audio
                              ? 'Tab audio active'
                              : vision
                                ? 'Visual sampling authorized'
                                : 'Connected · Capture off';
    if (previous !== lifecycleTitle) {
      actionNotice = '';
      clearTimeout(noticeTimer);
    }
  }
  let overlayWork = Promise.resolve(false);
  let companionTabId: number | undefined;
  let pendingDemand: { tabId?: number; windowId?: number } | null = null;
  const pendingShortcuts = new Set<Shortcut>();
  const selectionMenu = 'shadow-mind-analyze-selection';
  let badgeUpdate = Promise.resolve();
  function updateBadge() {
    const next = badgeUpdate
      .catch(() => {})
      .then(async () => {
        const image = capturingImage || shortcutIndicator;
        const text = image ? 'IMG' : speechIndicator ? 'ON' : '';
        const title =
          'Shadow Mind · ' + (image ? 'Image action in progress' : actionNotice || lifecycleTitle);
        await chrome.action.setBadgeText({ text });
        const presentation = JSON.stringify([text, title]);
        if (lastPresentation !== presentation) {
          // A title failure must not invalidate a successfully updated capture badge.
          try {
            await chrome.action.setTitle({ title });
            lastPresentation = presentation;
          } catch {
            /* Retry on the next state update. */
          }
        }
      });
    badgeUpdate = next;
    return next;
  }
  function discardImage(intent = pendingImage) {
    if (!intent || pendingImage !== intent) return;
    clearTimeout(intent.timer);
    pendingImage = null;
  }
  class UnsupportedTab extends Error {}
  async function activeTab(overlayOnly = false) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (
      tab?.id === undefined ||
      !tab.url ||
      !(overlayOnly ? allowedOverlayTab(tab.url) : allowedTab(tab.url)) ||
      tab.incognito ||
      tab.status === 'loading'
    )
      throw new UnsupportedTab(
        overlayOnly
          ? 'Browser-restricted page. Open a regular webpage or use Web Companion.'
          : 'Unsupported webpage. Switch to an eligible, approved webpage.',
      );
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
      if (pendingConnection || pendingEnd) return fail();
      pendingResume = null;
      const attempt = { starting: true };
      pendingConnection = attempt;
      try {
        await ensureOffscreen();
        const credential = await knowledgeCredential(true).catch(() => undefined);
        const profileId = credential
          ? command.profileId === undefined
            ? (await readKnowledgeCatalog().catch(() => null))?.defaultId
            : command.profileId
          : undefined;
        if (pendingConnection !== attempt) return fail();
        attempt.starting = false;
        const result = await workerCommand({
          type: 'create',
          ...(credential && { archiveCredential: credential }),
          ...(credential && profileId !== undefined && { knowledge: { credential, profileId } }),
        });
        if (pendingConnection !== attempt) return fail();
        if (result.ok && result.status.phase === 'ready' && chrome.storage?.local) {
          const saved = await chrome.storage.local.get(answerPreferencesKey).catch(() => ({}));
          if (pendingConnection !== attempt) return fail();
          const preferences = answerPreferencesSchema.safeParse(
            (saved as Record<string, unknown>)[answerPreferencesKey] ?? defaultAnswerPreferences,
          );
          if (preferences.success) {
            const updated = await workerCommand({
              type: 'control',
              action: { type: 'answer-preferences', preferences: preferences.data },
            }).catch(() => undefined);
            if (pendingConnection !== attempt) return fail();
            if (updated?.ok) return updated;
          }
        }
        return result;
      } finally {
        if (pendingConnection === attempt) pendingConnection = null;
      }
    }
    if (command.type === 'end') {
      if (pendingEnd) return pendingEnd;
      pendingCapture = null;
      pendingConnection = null;
      pendingResume = null;
      pendingDemand = null;
      discardImage();
      const ending = (async (): Promise<Reply> =>
        (await hasOffscreen())
          ? workerCommand(command)
          : { ok: true, status: initialStatus(enabled) })();
      pendingEnd = ending;
      try {
        return await ending;
      } finally {
        pendingEnd = null;
      }
    }
    if (
      (command.type === 'pause' && !command.speechOnly && !command.sourceChange) ||
      (command.type === 'vision' && !command.enabled)
    )
      discardImage();
    if (command.type === 'pause') {
      pendingCapture = null;
      if (!command.speechOnly && !command.sourceChange) pendingDemand = null;
    }
    if (
      command.type === 'inspect-meeting' ||
      command.type === 'inspect-overlay' ||
      command.type === 'inspect-live'
    ) {
      const overlayOnly = command.type !== 'inspect-meeting';
      const { id, url } = await activeTab(overlayOnly);
      let meeting: MeetingDocument;
      try {
        meeting = await identifyDocument(id, url);
      } catch (error) {
        if (!overlayOnly) throw error;
        return failure(
          'Browser-restricted page or tab access unavailable. Open a regular webpage or use Web Companion.',
        );
      }
      const current = await workerCommand({ type: 'status' });
      return current.ok
        ? {
            ...current,
            meeting,
            captionsAvailable: !!meetingPlatform(url),
          }
        : current;
    }
    if (command.type === 'begin') return capture(command);
    if (command.type === 'enable-overlay') {
      if (!(await activeDocument(command.meeting, true))) return fail();
      return workerCommand({ type: 'overlay-ready', meeting: command.meeting, select: true });
    }
    if (command.type === 'authorize-live') {
      if (command.reuseAuthorization || command.session) {
        const current = await currentSession();
        if (!current.ok) return current;
        if (current.status.session !== command.session || current.status.phase !== 'ready')
          return failure('The session changed. Review authorization again.');
        if (command.reuseAuthorization && !hasLiveGrant(current.status, command.meeting, command.input))
          return failure('Capture authorization changed. Review permissions and try again.');
      }
      if (command.input !== 'resume') return authorizeLive({ ...command, input: command.input });
      if (pendingResume || !enabled || command.authorized !== true) return fail();
      const operation = {};
      pendingResume = operation;
      try {
        if (!(await activeDocument(command.meeting, true)) || pendingResume !== operation) return fail();
        const resumed = await workerCommand({ type: 'control', action: { type: 'resume' } });
        if (!resumed.ok) return resumed;
        let result: Reply = resumed;
        for (const input of ['audio', 'vision'] as const) {
          if (pendingResume !== operation) return fail();
          if (resumed.status.controls?.[input] !== 'authorization') continue;
          const attempt = await authorizeLive({ ...command, input });
          if (!attempt.ok || result.ok) result = attempt;
        }
        return result;
      } finally {
        if (pendingResume === operation) pendingResume = null;
      }
    }
    if (command.type === 'allow-analysis' && !command.authorized) {
      pendingDemand = null;
      discardImage();
    }
    if (command.type === 'control' && command.action.type === 'pause') {
      pendingCapture = null;
      pendingResume = null;
      pendingDemand = null;
      discardImage();
    }
    if (command.type === 'status') {
      const revision = indicatorRevision;
      const [exists, shortcut] = await Promise.all([
        hasOffscreen(),
        enabled ? currentShortcut() : undefined,
      ]);
      const reply: Reply = pendingConnection?.starting
        ? { ok: true, status: { ...initialStatus(enabled), phase: 'connecting' } }
        : exists
          ? await workerCommand({ type: 'validate' })
          : { ok: true, status: initialStatus(enabled) };
      if (reply.ok && revision === indicatorRevision) {
        speechIndicator =
          reply.status.capture === 'active' ||
          Boolean(reply.status.visionGrant) ||
          reply.status.captionsActive === true;
        setLifecycleTitle({ ...reply.status, paused: Boolean(reply.status.controls?.paused) });
        shortcutIndicator = reply.status.takingScreenshot === true;
        void updateBadge().catch(() => {});
      }
      if (reply.ok && actionNotice && !reply.status.notice)
        return {
          ...reply,
          status: { ...reply.status, notice: actionNotice },
          ...(shortcut && { shortcut }),
        };
      return reply.ok && shortcut ? { ...reply, shortcut } : reply;
    }
    if (command.type === 'analyze-visible')
      return demand(
        command.attachment ? 'attachment' : 'screenshot',
        command.meeting
          ? { id: command.meeting.tabId, url: command.meeting.url, documentId: command.meeting.documentId, session: command.session }
          : undefined,
      );
    if (command.type === 'analyze-selection')
      return demand('selection', undefined, Boolean(command.attachment));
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
    if (!(await hasOffscreen())) return fail();
    if (command.type === 'knowledge-profile') {
      const credential = await knowledgeCredential().catch(() => undefined);
      if (!credential)
        return { ok: false, message: 'Open Settings to access your knowledge library.' };
      return workerCommand({ ...command, credential });
    }
    if (command.type === 'ask')
      return workerCommand({ ...command, requirePopupAuthorization: true });
    return workerCommand(command);
  }
  async function activeDocument(meeting: MeetingDocument, overlayOnly = false): Promise<boolean> {
    const tab = await activeTab(overlayOnly);
    return (
      tab.id === meeting.tabId &&
      tab.url === meeting.url &&
      (await identifyDocument(tab.id, tab.url)).documentId === meeting.documentId
    );
  }

  async function currentShortcut(): Promise<string | undefined> {
    const commands = await chrome.commands?.getAll?.().catch(() => undefined);
    return commands?.find((command) => command.name === screenshotCommand)?.shortcut || undefined;
  }

  function streamId(tabId: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const deadline = setTimeout(
        () => reject(new DOMException('Tab capture timed out', 'TimeoutError')),
        8000,
      );
      chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
        clearTimeout(deadline);
        if (chrome.runtime.lastError || !id) reject(new Error('Tab capture unavailable'));
        else resolve(id);
      });
    });
  }

  async function authorizeLive(
    command: Omit<Extract<PopupCommand, { type: 'authorize-live' }>, 'input'> & {
      input: 'audio' | 'vision';
    },
  ) {
    if (!enabled || command.authorized !== true || pendingCapture) return fail();
    const { meeting, input } = command;
    const intent = { id: crypto.randomUUID(), tabId: meeting.tabId };
    pendingCapture = intent;
    try {
      if (!(await activeDocument(meeting, true)) || pendingCapture !== intent)
        return failure('The approved tab changed. Review authorization again.');
      const prepared = await workerCommand({
        type: 'prepare-live',
        meeting,
        input,
        intentId: intent.id,
        ...(command.session && { session: command.session }),
        ...(command.reuseAuthorization && { reuseAuthorization: true }),
      });
      if (!prepared.ok || !prepared.inputs) return prepared.ok ? fail() : prepared;
      // Wait for the native registry to observe release of the stream before replacing it.
      let id: string | undefined;
      for (let attempt = 0; attempt < 8; attempt++) {
        if (!(await activeDocument(meeting, true)) || pendingCapture !== intent) return fail();
        try {
          id = await streamId(meeting.tabId);
          break;
        } catch (error) {
          if (attempt === 7 || (error instanceof DOMException && error.name === 'TimeoutError'))
            throw error;
          await new Promise((resolve) => setTimeout(resolve, 70));
        }
      }
      if (!id || !(await activeDocument(meeting, true)) || pendingCapture !== intent) return fail();
      return await workerCommand({
        type: 'start-live',
        meeting,
        intentId: intent.id,
        streamId: id,
      });
    } catch (error) {
      return failure(
        error instanceof UnsupportedTab
          ? error.message
          : error instanceof DOMException && error.name === 'TimeoutError'
            ? 'Browser capture request timed out. Retry authorization in the popup.'
            : 'Browser capture unavailable or permission denied. The requested input was not authorized.',
      );
    } finally {
      if (pendingCapture === intent) pendingCapture = null;
      await workerCommand({ type: 'cancel-live', intentId: intent.id }).catch(() => {});
    }
  }

  async function renderOverlay(meeting: MeetingDocument, data: OverlayRender | null) {
    if (!allowedOverlayTab(meeting.url)) return false;
    if (data) {
      const tab = await chrome.tabs.get(meeting.tabId);
      if (tab.incognito || tab.status === 'loading' || tab.url !== meeting.url) return false;
    }
    const presentation =
      data &&
      (await Promise.all([
        currentShortcut(),
        chrome.storage.local.get([themeKey, overlayGeometryKey]).catch(() => ({})),
      ]));
    const args: OverlayRender | null =
      data && presentation
        ? {
            ...(data.visible
              ? data
              : {
                  visible: false,
                  session: data.session,
                  live: null,
                  audio: false,
                  vision: false,
                  capturing: false,
                  notice: '',
                }),
            live: data.visible ? data.live : null,
            captureAvailable: enabled && allowedTab(meeting.url),
            ...(presentation[0] && { shortcut: presentation[0] }),
            appearance: readAppearance((presentation[1] as Record<string, unknown>)[themeKey]),
            overlayReset: overlayResetToken((presentation[1] as Record<string, unknown>)[themeKey]),
            overlayGeometry: readOverlayGeometry(
              (presentation[1] as Record<string, unknown>)[overlayGeometryKey],
              (presentation[1] as Record<string, unknown>)[themeKey],
            ),
          }
        : null;
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: meeting.tabId, documentIds: [meeting.documentId] },
      func: renderMeetingOverlay,
      args: [args],
    });
    if (frame?.documentId !== meeting.documentId || frame.result !== true) return false;
    return true;
  }

  async function frameMask(meeting: MeetingDocument) {
    if (!allowedOverlayTab(meeting.url)) return { ok: false };
    const tab = await chrome.tabs.get(meeting.tabId);
    if (tab.incognito || tab.status === 'loading' || tab.url !== meeting.url) return { ok: false };
    const document = await identifyDocument(meeting.tabId, meeting.url);
    if (document.documentId !== meeting.documentId) return { ok: false };
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: meeting.tabId, documentIds: [meeting.documentId] },
      func: meetingOverlayMask,
    });
    return frame?.documentId === meeting.documentId
      ? { ok: true, mask: frame.result ?? undefined }
      : { ok: false };
  }

  async function openLiveCompanion(code?: string, invitation = false): Promise<boolean> {
    if (invitation && code) {
      const created = await chrome.tabs.create({ url: sessionInvitationUrl(LIVE_VIEWER_URL, code) });
      companionTabId = created.id;
      return true;
    }
    const companion = new URL(LIVE_VIEWER_URL);
    const tabs = await chrome.tabs.query({ url: companion.origin + companion.pathname + '*' });
    const tab =
      tabs.find((candidate) => candidate.id === companionTabId) ??
      tabs.find((candidate) => {
        try {
          const url = new URL(candidate.url ?? '');
          return (
            !candidate.incognito &&
            url.origin === companion.origin &&
            url.pathname === companion.pathname
          );
        } catch {
          return false;
        }
      });
    if (code) companion.hash = new URLSearchParams({ handoff: code }).toString();
    if (tab?.id !== undefined) {
      await chrome.tabs.update(tab.id, { active: true, url: companion.href });
      await chrome.windows.update(tab.windowId, { focused: true });
      companionTabId = tab.id;
    } else {
      const created = await chrome.tabs.create({ url: companion.href });
      companionTabId = created.id;
    }
    return true;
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

  function failure(message: string): Reply {
    return { ok: false, message };
  }

  async function currentSession() {
    return (await hasOffscreen())
      ? workerCommand({ type: 'status' })
      : { ok: true as const, status: initialStatus(enabled) };
  }

  async function visibleScreenshot(windowId: number, same: () => Promise<boolean>) {
    const wait = lastVisibleCapture + 550 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    if (!(await same())) throw new Error('The approved tab changed.');
    lastVisibleCapture = Date.now();
    return chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 90 });
  }

  async function demand(
    kind: 'screenshot' | 'attachment' | 'selection',
    expected?: {
      id?: number | undefined;
      url?: string | undefined;
      documentId?: string | undefined;
      session?: string | undefined;
    },
    attachSelection = false,
  ): Promise<Reply> {
    if (pendingDemand || capturingImage) return failure('A capture is already in progress.');
    if (!enabled) return failure('On-demand input is disabled in this extension build.');
    const operation: { tabId?: number; windowId?: number } = {};
    pendingDemand = operation;
    let showingCapture = false;
    try {
      const status = await currentSession();
      if (!status.ok) return status;
      const { session, analysisAllowed, analysisPending, controls, attachments } = status.status;
      if (expected?.session && session !== expected.session)
        return failure('The session changed. Review authorization again.');
      if (status.status.phase !== 'ready' || !session)
        return failure(
          status.status.outcome === 'failed'
            ? 'Connection unavailable. Review connectivity in the extension popup.'
            : status.status.outcome === 'expired'
              ? 'Session expired. Create a new session.'
              : 'Create a session first.',
        );
      if (controls?.paused)
        return failure('Session paused. Resume with renewed authorization where required.');
      if (!analysisAllowed)
        return failure('Authorization required. Allow on-demand analysis in the extension popup.');
      if (analysisPending) return failure('Wait for the current analysis to finish.');
      if (kind === 'attachment' && (attachments?.length ?? 0) >= maxAttachments)
        return failure('Remove an attachment before adding another.');
      const tab = await activeTab(true);
      if (
        expected &&
        ((expected.id !== undefined && expected.id !== tab.id) ||
          (expected.url && expected.url !== tab.url))
      )
        return failure('The approved tab is no longer active.');
      operation.tabId = tab.id;
      operation.windowId = tab.windowId;
      const meeting = await identifyDocument(tab.id, tab.url);
      const same = async () =>
        pendingDemand === operation &&
        (await activeDocument(meeting, true)) &&
        pendingDemand === operation;
      if ((expected?.documentId && expected.documentId !== meeting.documentId) || !(await same()))
        return failure('The approved tab changed.');
      if (kind === 'selection') {
        const text = await readSelection(
          meeting.tabId,
          meeting.documentId,
          meeting.url,
          maxSelectionChars,
        );
        if (!(await same())) return failure('The approved tab changed.');
        if (!text.trim()) return failure('No text selected.');
        if (text.length > maxSelectionChars) return failure('Select up to 4,000 characters.');
        return await workerCommand({
          type: 'analysis-selection',
          text,
          session,
          ...(attachSelection && { attachment: true }),
        });
      }
      showingCapture = true;
      capturingImage = true;
      await updateBadge();
      void workerCommand({ type: 'analysis-notice', message: 'Capturing screenshot…' }).catch(
        () => {},
      );
      const mask = await frameMask(meeting);
      if (!mask.ok || !(await same())) return failure('The approved tab changed.');
      const screenshot = await visibleScreenshot(tab.windowId, same);
      if (!(await same())) return failure('The approved tab changed.');
      const frame = await normalizeVisibleFrame(
        screenshot,
        maxAttachmentBytes,
        mask.mask,
        await readScreenshotQuality(),
      );
      const thumbnail = kind === 'attachment' ? await screenshotThumbnail(frame) : undefined;
      if (!(await same())) return failure('The approved tab changed.');
      return await workerCommand({
        type: 'analysis-image',
        frame,
        session,
        ...(thumbnail && { thumbnail }),
      });
    } catch (error) {
      if (error instanceof UnsupportedTab) return failure(error.message);
      return failure(
        kind === 'selection'
          ? 'Could not read the selection. Use an approved, active webpage.'
          : 'Could not capture this tab. Check permissions or try a smaller visible area.',
      );
    } finally {
      if (pendingDemand === operation) pendingDemand = null;
      if (showingCapture) {
        capturingImage = false;
        await updateBadge().catch(() => {});
      }
    }
  }

  async function feedback(message: string, showPopup = false) {
    if (await hasOffscreen())
      await workerCommand({ type: 'analysis-notice', message }).catch(() => {});
    actionNotice = message;
    clearTimeout(noticeTimer);
    if (message)
      noticeTimer = setTimeout(() => {
        actionNotice = '';
        void updateBadge().catch(() => {});
      }, 8000);
    await updateBadge().catch(() => {});
    if (showPopup) {
      try {
        if (!chrome.action.openPopup) throw new Error('Popup unavailable');
        await chrome.action.openPopup();
      } catch {
        // Do not resurrect expired feedback or overwrite a newer action notice.
        if (actionNotice === message && message) {
          actionNotice = message + ' Open the toolbar popup to continue.';
          await updateBadge().catch(() => {});
        }
      }
    }
  }

  async function dispatchShortcut(command: Shortcut, tab?: chrome.tabs.Tab) {
    const lifecycle =
      command === 'assistant-toggle' || command === 'end-session' || command === 'stop-generation';
    if (pendingShortcuts.has(command) || (!lifecycle && pendingShortcuts.size)) return;
    pendingShortcuts.add(command);
    try {
      if (
        command === screenshotCommand ||
        command === 'capture-attachment' ||
        command === 'analyze-selection'
      ) {
        const result = await demand(
          command === screenshotCommand
            ? 'screenshot'
            : command === 'capture-attachment'
              ? 'attachment'
              : 'selection',
          tab,
        );
        if (!result.ok) await feedback(result.message, true);
        else if (command === 'capture-attachment') await feedback('Screenshot added.');
        else await feedback('Analysis submitted.');
        return;
      }
      const reply = await currentSession();
      if (!reply.ok) return await feedback(reply.message, true);
      const { phase, controls, viewerMode } = reply.status;
      if (command === 'end-session' || command === 'open-companion') {
        const result = await handle({ type: command === 'end-session' ? 'end' : 'open-companion' });
        if (!result.ok) await feedback(result.message, true);
        return;
      }
      if (phase === 'idle' && command === 'assistant-toggle') {
        const result = await handle({ type: 'connect' });
        await feedback(result.ok ? result.status.notice : result.message, true);
        return;
      }
      if (phase !== 'ready')
        return await feedback(
          phase === 'idle' ? 'Create a session first.' : 'Wait for the session to finish changing.',
          true,
        );
      if (command === 'assistant-toggle') {
        if (controls?.paused?.audio || controls?.paused?.vision) {
          const prompt = await handle({ type: 'resume-prompt', visible: true });
          await feedback(prompt.ok ? 'Authorize capture to resume.' : prompt.message, true);
          return;
        }
        const result = await handle({
          type: 'control',
          action: { type: controls?.paused ? 'resume' : 'pause' },
        });
        await feedback(
          result.ok ? (controls?.paused ? 'Session resumed.' : 'Session paused.') : result.message,
          !result.ok,
        );
        return;
      }
      if (command === 'focus-ask') {
        const result = await workerCommand({ type: 'ask-focus' });
        if (!result.ok) await feedback(result.message, true);
        else {
          try {
            if (!chrome.action.openPopup) throw new Error('Popup unavailable');
            await chrome.action.openPopup();
          } catch {
            await feedback('Open the toolbar popup to focus Ask AI.');
          }
        }
        return;
      }
      if (
        command === 'generate-answer' ||
        command === 'stop-generation' ||
        command === 'regenerate-answer'
      ) {
        if (!reply.status.session) return await feedback('Create a session first.', true);
        const result = await workerCommand({
          type: 'ask-shortcut',
          session: reply.status.session,
          operation:
            command === 'generate-answer'
              ? 'generate'
              : command === 'stop-generation'
                ? 'stop'
                : 'regenerate',
        });
        if (!result.ok) await feedback(result.message, true);
        return;
      }
      if (command === 'toggle-overlay') {
        const active = await activeTab(true);
        if (tab?.id !== undefined && tab.id !== active.id)
          return await feedback('The approved tab changed.', true);
        const result = await workerCommand({
          type: 'toggle-overlay',
          meeting: await identifyDocument(active.id, active.url),
        });
        if (!result.ok) await feedback(result.message, true);
        return;
      }
      if (controls?.paused)
        return await feedback('Resume the session before changing capture.', true);
      if (viewerMode !== 'live' || !enabled)
        return await feedback('Open the overlay or companion to control capture.', true);
      const type = command === 'audio-toggle' ? 'audio' : 'vision';
      const turningOn = controls?.[type] !== 'active' && controls?.[type] !== 'authorization';
      const result = await handle({ type: 'control', action: { type, enabled: turningOn } });
      await feedback(
        result.ok
          ? turningOn
            ? 'Authorize capture in the extension popup.'
            : `${type === 'audio' ? 'Audio' : 'Video'} turned off.`
          : result.message,
        turningOn || !result.ok,
      );
    } catch (error) {
      await feedback(
        error instanceof UnsupportedTab
          ? error.message
          : 'Could not complete the shortcut. Check the approved tab and session.',
        true,
      ).catch(() => {});
    } finally {
      pendingShortcuts.delete(command);
    }
  }

  async function previewImage(
    command: Extract<PopupCommand, { type: 'preview-image' }>,
    owner?: string,
  ): Promise<Reply> {
    if (!enabled || command.authorized !== true || capturingImage || pendingDemand) return fail();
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
      const mask = await frameMask(intent.meeting);
      if (!mask.ok || !(await sameDocument(intent))) return failure('The approved tab changed.');
      const screenshot = await visibleScreenshot(intent.windowId, () => sameDocument(intent));
      if (!(await sameDocument(intent))) return fail();
      const frame = await normalizeVisibleFrame(
        screenshot,
        undefined,
        mask.mask,
        await readScreenshotQuality(),
      );
      if (!(await sameDocument(intent))) return fail();
      intent.frame = frame;
      intent.timer = setTimeout(() => discardImage(intent), 30_000);
      return { ...status, preview: { id: intent.id, url: 'data:image/jpeg;base64,' + frame.data } };
    } catch (error) {
      return failure(
        error instanceof UnsupportedTab
          ? error.message
          : 'Could not capture the approved tab. Check browser permissions and retry.',
      );
    } finally {
      if (!intent.frame) discardImage(intent);
      capturingImage = false;
      await updateBadge().catch(() => {});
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
      const id = await streamId(tabId);
      if (!(await sameTab())) return fail();
      return await workerCommand({
        type: source === 'frame' ? 'frame' : 'start',
        tabId,
        intentId: intent.id,
        streamId: id,
      });
    } finally {
      if (pendingCapture === intent) pendingCapture = null;
    }
  }
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return false;
    const popup =
      sender.url === chrome.runtime.getURL('popup.html') && (!sender.tab || sender.frameId === 0);
    if (sender.tab && !popup) {
      const action: unknown = message?.action;
      const session: unknown = message?.session;
      const control = liveControlActionSchema.safeParse(action);
      const ask = askActionSchema.safeParse(action);
      const draft =
        action &&
        typeof action === 'object' &&
        'type' in action &&
        action.type === 'ask-draft' &&
        'draft' in action &&
        typeof action.draft === 'string' &&
        action.draft.length <= maxAskText
          ? action.draft
          : undefined;
      const removal =
        action &&
        typeof action === 'object' &&
        'type' in action &&
        action.type === 'remove-ask-attachment' &&
        'id' in action
          ? idSchema.safeParse(action.id)
          : undefined;
      if (
        message?.target !== 'meeting-overlay' ||
        typeof session !== 'string' ||
        !idSchema.safeParse(session).success ||
        sender.frameId !== 0 ||
        sender.tab.id === undefined ||
        !sender.documentId ||
        !sender.url ||
        sender.tab.incognito ||
        !allowedOverlayTab(sender.url) ||
        (action !== 'capture' &&
          action !== 'close' &&
          action !== 'open-popup' &&
          action !== 'save-geometry' &&
          action !== 'end-session' &&
          action !== 'analyze-visible' &&
          action !== 'ask-attachment' &&
          action !== 'ask-selection' &&
          action !== 'clear-selection' &&
          draft === undefined &&
          !removal?.success &&
          !ask.success &&
          !control.success)
      )
        return false;
      if (action === 'save-geometry') {
        const meeting = { tabId: sender.tab.id, documentId: sender.documentId, url: sender.url };
        void (async () => {
          const checked = await workerCommand({
            type: 'overlay-action',
            action: 'save-geometry',
            meeting,
            session,
          });
          if (!checked.ok) return false;
          const stored = await chrome.storage.local.get(themeKey);
          const appearance = stored[themeKey];
          const geometry = readOverlayGeometry(message.geometry, appearance);
          if (!geometry) return false;
          const reset = overlayResetToken(appearance);
          await chrome.storage.local.set({
            [overlayGeometryKey]: {
              ...geometry,
              overlaySize: readAppearance(appearance).overlaySize,
              ...(reset && { overlayReset: reset }),
            },
          });
          return true;
        })().then(respond, () => respond(false));
        return true;
      }
      // General-page overlays may send manual questions, but never acquire
      // capture or page content through the overlay-only permission.
      if (
        (!enabled || !allowedTab(sender.url)) &&
        (action === 'capture' ||
          action === 'analyze-visible' ||
          action === 'ask-attachment' ||
          action === 'ask-selection' ||
          (control.success &&
            (control.data.type === 'audio' || control.data.type === 'vision') &&
            control.data.enabled))
      ) {
        respond(
          'Capture is unavailable on this webpage. Ask AI manually or open an approved capture page.',
        );
        return false;
      }
      if (ask.success) {
        if (ask.data.type === 'voice') {
          respond('Record voice questions in the extension popup.');
          return false;
        }
        if (ask.data.type !== 'stop' && message.authorizedUse !== true) {
          respond('Confirm consent before requesting AI assistance.');
          return false;
        }
        void workerCommand({
          type: 'ask',
          action: ask.data,
          session,
          meeting: { tabId: sender.tab.id, documentId: sender.documentId, url: sender.url },
        }).then(
          (reply) =>
            respond(
              reply.ok
                ? ask.data.type === 'submit' && reply.analysisId
                  ? { analysisId: reply.analysisId }
                  : true
                : reply.message,
            ),
          () => respond(false),
        );
        return true;
      }
      if (
        action === 'analyze-visible' ||
        action === 'ask-attachment' ||
        action === 'ask-selection'
      ) {
        const tab = sender.tab;
        const url = sender.url;
        const documentId = sender.documentId;
        const capture = async () => {
          // Validate the live, visible overlay and its session before any collection.
          const meeting = { tabId: tab.id!, url, documentId };
          const verified = await workerCommand({
            type: 'overlay-action',
            action: 'open-popup',
            meeting,
            session,
          });
          if (!verified.ok) return verified;
          if (action !== 'analyze-visible' && message.authorizedUse !== true)
            return failure('Confirm consent before capturing.');
          if (!verified.status.analysisAllowed)
            return failure('Authorize on-demand analysis in the extension popup, then retry.');
          return demand(
            action === 'ask-attachment'
              ? 'attachment'
              : action === 'ask-selection'
                ? 'selection'
                : 'screenshot',
            { id: tab.id, url, documentId, session },
            action === 'ask-selection',
          );
        };
        void capture().then(
          async (reply) => {
            if (!reply.ok)
              await feedback(
                reply.message,
                action === 'analyze-visible' ||
                  reply.message.startsWith('Authorize on-demand analysis'),
              ).catch(() => {});
            respond(reply.ok ? true : reply.message);
          },
          () => respond(false),
        );
        return true;
      }
      void workerCommand({
        type: 'overlay-action',
        session,
        meeting: { tabId: sender.tab.id, documentId: sender.documentId, url: sender.url },
        action:
          action === 'capture' ||
          action === 'close' ||
          action === 'clear-selection' ||
          action === 'open-popup' ||
          action === 'end-session'
            ? action
            : draft !== undefined
              ? { type: 'ask-draft', draft }
              : removal?.success
                ? { type: 'remove-ask-attachment', id: removal.data }
                : control.data!,
      }).then(
        async (reply) => {
          if (!reply?.ok) {
            respond(reply?.message ?? false);
            return;
          }
          if (action === 'end-session' || (control.success && control.data.type === 'pause')) {
            pendingCapture = null;
            pendingResume = null;
            pendingDemand = null;
            discardImage();
          }
          if (
            action === 'open-popup' ||
            (control.success &&
              ((control.data.type === 'resume' && reply.status.resumePrompt) ||
                ((control.data.type === 'audio' || control.data.type === 'vision') &&
                  control.data.enabled)))
          ) {
            try {
              if (!chrome.action.openPopup) throw new Error('Popup unavailable');
              await chrome.action.openPopup();
            } catch {
              respond('Open Shadow Mind using its browser toolbar icon.');
              return;
            }
          }
          respond(true);
        },
        () => respond(false),
      );
      return true;
    }
    if (sender.url === chrome.runtime.getURL('offscreen.html')) {
      if (message?.target === 'render-overlay') {
        overlayWork = overlayWork
          .catch(() => false)
          .then(() => renderOverlay(message.meeting, message.data));
        void overlayWork.then(respond, () => respond(false));
        return true;
      }
      if (message?.target === 'overlay-mask') {
        void frameMask(message.meeting).then(respond, () => respond({ ok: false }));
        return true;
      }
      if (message?.target === 'open-live-companion') {
        void openLiveCompanion(message.code, message.invitation === true).then(respond, () =>
          respond(false),
        );
        return true;
      }
    }
    if (
      (message?.target === 'read-visible-caption' ||
        message?.target === 'confirm-meeting' ||
        message?.target === 'confirm-overlay') &&
      sender.url === chrome.runtime.getURL('offscreen.html') &&
      Number.isInteger(message.tabId) &&
      typeof message.url === 'string' &&
      typeof message.documentId === 'string' &&
      (message.target === 'read-visible-caption'
        ? allowedTab(message.url)
        : allowedOverlayTab(message.url))
    ) {
      void chrome.tabs
        .get(message.tabId)
        .then(async (tab) => {
          if (tab.incognito || tab.status === 'loading' || tab.url !== message.url)
            throw new Error('Meeting changed');
          if (message.target === 'confirm-meeting' || message.target === 'confirm-overlay') {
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
      indicatorRevision++;
      speechIndicator =
        message.capture === 'active' ||
        Boolean(message.visionGrant) ||
        message.captionsActive === true;
      shortcutIndicator = message.takingScreenshot === true;
      setLifecycleTitle(message);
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
    if (message?.target !== 'worker' || !popup) return false;
    void handle(message.command as PopupCommand, sender.documentId).then(
      async (reply) => {
        if (
          !reply.ok &&
          (message.command?.type === 'analyze-visible' ||
            message.command?.type === 'analyze-selection')
        )
          await feedback(reply.message).catch(() => {});
        respond(reply);
      },
      (error) =>
        respond(error instanceof UnsupportedTab ? failure(error.message) : fail()),
    );
    return true;
  });
  chrome.storage?.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[answerPreferencesKey]) {
      const preferences = answerPreferencesSchema.safeParse(
        changes[answerPreferencesKey].newValue === undefined
          ? defaultAnswerPreferences
          : changes[answerPreferencesKey].newValue,
      );
      if (preferences.success) {
        const prior = answerPreferencesSchema.safeParse(
          changes[answerPreferencesKey].oldValue ?? defaultAnswerPreferences,
        );
        void (async () => {
          const current = await currentSession();
          if (!current.ok || current.status.phase !== 'ready') return;
          const mode = prior.success && prior.data.mode === preferences.data.mode
            ? current.status.controls?.answerPreferences?.mode ?? preferences.data.mode
            : preferences.data.mode;
          await workerCommand({
            type: 'control',
            action: { type: 'answer-preferences', preferences: { ...preferences.data, mode } },
          });
        })().catch(() => {});
      }
    }
    if (area === 'local' && changes[themeKey])
      void workerCommand({ type: 'refresh-overlay' }).catch(() => {});
  });
  chrome.commands?.onCommand.addListener((command, tab) => {
    if (isShortcut(command)) void dispatchShortcut(command, tab);
  });
  if (enabled && chrome.contextMenus) {
    chrome.runtime.onInstalled.addListener(() => {
      chrome.contextMenus.create(
        {
          id: selectionMenu,
          title: 'Analyze selected text with Shadow Mind',
          contexts: ['selection'],
          documentUrlPatterns: approvedSelectionPatterns(),
        },
        () => {
          void chrome.runtime.lastError;
        },
      );
    });
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId !== selectionMenu) return;
      if (info.frameId || info.editable) {
        void feedback(
          info.editable
            ? 'Unsupported selection. Select text outside editable fields.'
            : 'Unsupported selection. Select text on the main approved page.',
          true,
        ).catch(() => {});
        return;
      }
      if (!tab || tab.incognito || !allowedTab(tab.url) || !allowedTab(info.pageUrl)) {
        void feedback('Unsupported webpage. Switch to an eligible, approved webpage.', true).catch(
          () => {},
        );
        return;
      }
      if (tab.url !== info.pageUrl || tab.status === 'loading') {
        void feedback(
          'The approved tab changed. Return to the approved source or authorize another.',
          true,
        ).catch(() => {});
        return;
      }
      void dispatchShortcut('analyze-selection', tab);
    });
  }
  chrome.windows?.onFocusChanged?.addListener((id) => {
    if (
      pendingDemand?.windowId !== undefined &&
      pendingDemand.windowId !== id &&
      id !== chrome.windows.WINDOW_ID_NONE
    )
      pendingDemand = null;
  });
  chrome.tabs.onActivated?.addListener(({ tabId, windowId }) => {
    if (pendingDemand?.windowId === windowId && pendingDemand.tabId !== tabId) pendingDemand = null;
    if (pendingImage?.windowId === windowId && pendingImage.meeting.tabId !== tabId) discardImage();
  });
  async function tabGone(id: number) {
    if (pendingDemand?.tabId === id) pendingDemand = null;
    if (pendingImage?.meeting.tabId === id) discardImage();
    if (pendingCapture && (pendingCapture.tabId === null || pendingCapture.tabId === id))
      pendingCapture = null;
    await workerCommand({ type: 'tab-gone', tabId: id });
  }
  // Reconcile persisted browser presentation after the background worker restarts.
  // A stale response cannot overwrite a newer offscreen capture-state publication.
  void (async () => {
    const revision = indicatorRevision;
    const reply = await currentSession();
    if (!reply.ok || revision !== indicatorRevision) return;
    speechIndicator =
      reply.status.capture === 'active' ||
      Boolean(reply.status.visionGrant) ||
      reply.status.captionsActive === true;
    shortcutIndicator = reply.status.takingScreenshot === true;
    setLifecycleTitle({ ...reply.status, paused: Boolean(reply.status.controls?.paused) });
    // Apply the reference badge color even before the next offscreen publication.
    await chrome.action.setBadgeBackgroundColor({ color: '#b91c1c' }).catch(() => {});
    await updateBadge();
  })().catch(() => {});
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
