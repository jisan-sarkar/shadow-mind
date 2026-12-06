import { afterEach, expect, it, vi } from 'vitest';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

const messaging = vi.hoisted(() => ({ workerCommand: vi.fn(), ensureOffscreen: vi.fn() }));
vi.mock('../lib/messaging', () => messaging);
vi.mock('../capture/visible-frame', () => ({
  screenshotThumbnail: async () => 'data:image/jpeg;base64,dGh1bWI=',
  normalizeVisibleFrame: async () => ({ mimeType: 'image/jpeg', data: 'c3ludGhldGlj' }),
}));
vi.mock('../lib/offscreen', () => ({
  ensureOffscreen: messaging.ensureOffscreen,
  hasOffscreen: async () => true,
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const meeting = { tabId: 5, url: 'https://meet.google.com/abc-defg-hij', documentId: 'original' };
async function setup(url = meeting.url) {
  const id = 'synthetic-extension';
  const extensionUrl = (name: string) => `chrome-extension://${id}/${name}`;
  const listeners = vi.fn();
  const onUpdated = vi.fn();
  const getMediaStreamId = vi.fn();
  const captureVisibleTab = vi.fn();
  const onActivated = vi.fn();
  const onCommand = vi.fn();
  const onInstalled = vi.fn();
  const onMenuClick = vi.fn();
  const createMenu = vi.fn();
  const executeScript = vi.fn(async (details?: { func?: { name?: string }; args?: unknown[] }) => [
    {
      result: details?.func?.name === 'meetingOverlayMask' ? undefined : url,
      documentId: meeting.documentId,
    },
  ]);
  const query = vi.fn(async () => [{ id: meeting.tabId, url, windowId: 8 }]);
  messaging.ensureOffscreen.mockReset().mockResolvedValue(undefined);
  messaging.workerCommand.mockReset().mockResolvedValue({ ok: true, status: initialStatus(true) });
  vi.stubEnv('VITE_ENABLE_MEDIA', 'true');
  vi.stubGlobal('defineBackground', (setup: () => void) => setup);
  vi.stubGlobal('chrome', {
    runtime: {
      id,
      getURL: extensionUrl,
      onMessage: { addListener: listeners },
      onInstalled: { addListener: onInstalled },
    },
    contextMenus: { create: createMenu, onClicked: { addListener: onMenuClick } },
    tabs: {
      query,
      get: async () => ({ id: meeting.tabId, url, windowId: 8 }),
      captureVisibleTab,
      onActivated: { addListener: onActivated },
      onUpdated: { addListener: onUpdated },
      onRemoved: { addListener: vi.fn() },
    },
    action: {
      setBadgeText: vi.fn().mockResolvedValue(undefined),
      setBadgeBackgroundColor: vi.fn().mockResolvedValue(undefined),
      setTitle: vi.fn().mockResolvedValue(undefined),
      openPopup: vi.fn().mockResolvedValue(undefined),
    },
    scripting: { executeScript },
    commands: { onCommand: { addListener: onCommand } },
    tabCapture: { getMediaStreamId, onStatusChanged: { addListener: vi.fn() } },
  });
  const { default: background } = await import('../entrypoints/background');
  (background as unknown as () => void)();
  // The worker reconciles the toolbar presentation once on startup. Verify that
  // initial read before isolating each test's command assertions.
  await vi.waitFor(() => expect(chrome.action.setTitle).toHaveBeenCalledOnce());
  expect(chrome.action.setBadgeBackgroundColor).toHaveBeenCalledWith({ color: '#b91c1c' });
  expect(messaging.workerCommand).toHaveBeenCalledExactlyOnceWith({ type: 'status' });
  messaging.workerCommand.mockClear();
  const send = (command: PopupCommand, documentId = 'popup-document', inTab = false) =>
    new Promise<Reply>((resolve) => {
      listeners.mock.calls[0]?.[0](
        { target: 'worker', command },
        {
          id,
          url: extensionUrl('popup.html'),
          documentId,
          ...(inTab && { tab: { id: 17 }, frameId: 0 }),
        },
        resolve,
      );
    });
  return {
    send,
    query,
    executeScript,
    getMediaStreamId,
    onUpdated,
    captureVisibleTab,
    onActivated,
    onCommand,
    onInstalled,
    onMenuClick,
    createMenu,
  };
}

it('connects before joining a meeting without requesting any tab access', async () => {
  const { send, query, executeScript } = await setup('https://example.test/');
  await expect(send({ type: 'connect' })).resolves.toMatchObject({ ok: true });
  expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'create' });
  expect(query).not.toHaveBeenCalled();
  expect(executeScript).not.toHaveBeenCalled();
  await expect(send({ type: 'inspect-meeting' })).resolves.toMatchObject({ ok: false });
});

it('mounts the overlay on a regular webpage without granting capture', async () => {
  const url = 'https://example.test/';
  const { send, getMediaStreamId, captureVisibleTab } = await setup(url);
  const document = { ...meeting, url };
  await expect(send({ type: 'inspect-overlay' })).resolves.toMatchObject({
    ok: true,
    meeting: document,
    captionsAvailable: false,
  });
  await expect(send({ type: 'enable-overlay', meeting: document })).resolves.toMatchObject({
    ok: true,
  });
  expect(messaging.workerCommand).toHaveBeenCalledWith({
    type: 'overlay-ready',
    meeting: document,
    select: true,
  });
  await expect(send({ type: 'inspect-meeting' })).resolves.toMatchObject({ ok: false });
  await expect(
    send({ type: 'begin', source: 'tab_audio', authorized: true, meeting: document }),
  ).resolves.toMatchObject({ ok: false });
  expect(getMediaStreamId).not.toHaveBeenCalled();
  expect(captureVisibleTab).not.toHaveBeenCalled();
});

it('allows explicit live-input inspection on a regular page without starting capture', async () => {
  const url = 'https://example.test/';
  const { send, getMediaStreamId, captureVisibleTab } = await setup(url);
  await expect(send({ type: 'inspect-live' })).resolves.toMatchObject({
    ok: true,
    meeting: { ...meeting, url },
    captionsAvailable: false,
  });
  expect(getMediaStreamId).not.toHaveBeenCalled();
  expect(captureVisibleTab).not.toHaveBeenCalled();
});

it('rejects reuse of capture authorization for a different document', async () => {
  const { send, getMediaStreamId } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: {
      ...initialStatus(true),
      phase: 'ready',
      session: 'session',
      liveGrants: { audio: { ...meeting, documentId: 'old' } },
    },
  });
  await expect(send({
    type: 'authorize-live',
    meeting,
    input: 'audio',
    session: 'session',
    authorized: true,
    reuseAuthorization: true,
  })).resolves.toMatchObject({ ok: false, message: expect.stringContaining('authorization changed') });
  expect(getMediaStreamId).not.toHaveBeenCalled();
});

it('reports restricted browser pages before attempting overlay injection', async () => {
  const { send, executeScript } = await setup('chrome://extensions');
  await expect(send({ type: 'inspect-overlay' })).resolves.toMatchObject({
    ok: false,
    message: expect.stringContaining('Browser-restricted page'),
  });
  expect(executeScript).not.toHaveBeenCalled();
});

it('restores session status in a top-level extension popup tab', async () => {
  const { send } = await setup();
  await expect(send({ type: 'status' }, 'standalone-popup', true)).resolves.toMatchObject({
    ok: true,
  });
  expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'validate' });
});

it.each([false, true])('focuses Ask AI in the popup with overlayReady=%s', async (overlayReady) => {
  const { onCommand } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: {
      ...initialStatus(true),
      phase: 'ready',
      overlayReady,
      controls: { view: 'overlay' },
    },
  });
  onCommand.mock.calls[0]?.[0]('focus-ask');
  await vi.waitFor(() => {
    expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'ask-focus' });
    expect(chrome.action.openPopup).toHaveBeenCalledOnce();
  });
});

it('coalesces End and rejects Create until the previous session is cleared', async () => {
  const { send } = await setup();
  const ending = Promise.withResolvers<Reply>();
  messaging.workerCommand.mockReturnValueOnce(ending.promise);
  const first = send({ type: 'end' });
  const second = send({ type: 'end' });
  await expect(send({ type: 'connect' })).resolves.toMatchObject({ ok: false });
  ending.resolve({ ok: true, status: initialStatus(true) });
  await expect(first).resolves.toMatchObject({ ok: true });
  await expect(second).resolves.toMatchObject({ ok: true });
  expect(messaging.workerCommand).toHaveBeenCalledTimes(1);
  await expect(send({ type: 'connect' })).resolves.toMatchObject({ ok: true });
});

it('ignores a cancelled Create reply after another session starts', async () => {
  const { send } = await setup();
  const late = Promise.withResolvers<Reply>();
  messaging.workerCommand.mockReturnValueOnce(late.promise);
  const first = send({ type: 'connect' });
  await vi.waitFor(() => expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'create' }));
  await expect(send({ type: 'end' })).resolves.toMatchObject({ ok: true });
  await expect(send({ type: 'connect' })).resolves.toMatchObject({ ok: true });
  late.resolve({ ok: true, status: { ...initialStatus(true), phase: 'ready' } });
  await expect(first).resolves.toMatchObject({ ok: false });
});

it('rejects a same-URL reload between consent and activation', async () => {
  const { send, executeScript } = await setup();
  await expect(send({ type: 'inspect-meeting' })).resolves.toMatchObject({ ok: true, meeting });
  executeScript.mockResolvedValue([{ result: meeting.url, documentId: 'replacement' }]);
  await expect(
    send({ type: 'begin', source: 'captions', authorized: true, meeting }),
  ).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'prepare-capture' }),
  );
});

it('ignores a native stream ID returned after Pause', async () => {
  const { send, getMediaStreamId } = await setup();
  const start = send({ type: 'begin', source: 'tab_audio', authorized: true, meeting });
  await vi.waitFor(() => expect(getMediaStreamId).toHaveBeenCalledOnce());
  await expect(send({ type: 'pause' })).resolves.toMatchObject({ ok: true });
  getMediaStreamId.mock.calls[0]?.[1]('late-stream');
  await expect(start).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'start' }),
  );
});

it('releases a capture attempt when Chrome does not return a stream ID', async () => {
  const { send, getMediaStreamId } = await setup();
  vi.useFakeTimers();
  try {
    const start = send({ type: 'begin', source: 'tab_audio', authorized: true, meeting });
    await vi.advanceTimersByTimeAsync(8000);
    await expect(start).resolves.toMatchObject({ ok: false });
    const retry = send({ type: 'begin', source: 'tab_audio', authorized: true, meeting });
    await vi.advanceTimersByTimeAsync(0);
    expect(getMediaStreamId).toHaveBeenCalledTimes(2);
    getMediaStreamId.mock.calls[1]?.[1]('fresh-stream');
    await expect(retry).resolves.toMatchObject({ ok: true });
  } finally {
    vi.useRealTimers();
  }
});

it('cancels a caption start during document lookup', async () => {
  const { send, executeScript } = await setup();
  const document = Promise.withResolvers<{ result: string; documentId: string }[]>();
  executeScript.mockReturnValueOnce(document.promise);
  const start = send({ type: 'begin', source: 'captions', authorized: true, meeting });
  await vi.waitFor(() => expect(executeScript).toHaveBeenCalledOnce());
  await expect(send({ type: 'pause' })).resolves.toMatchObject({ ok: true });
  document.resolve([{ result: meeting.url, documentId: meeting.documentId }]);
  await expect(start).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).toHaveBeenCalledExactlyOnceWith({ type: 'pause' });
});

it('requires an enabled Vision grant before requesting a screenshot', async () => {
  const { send, captureVisibleTab } = await setup();
  await expect(send({ type: 'preview-image', authorized: true, meeting })).resolves.toMatchObject({
    ok: false,
  });
  expect(captureVisibleTab).not.toHaveBeenCalled();
});

it('discards a screenshot when the active tab changes while the browser captures it', async () => {
  const { send, captureVisibleTab, onActivated } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: { ...initialStatus(true), vision: 'ready', visionGrant: 'fixture-grant' },
  });
  const image = Promise.withResolvers<string>();
  captureVisibleTab.mockReturnValue(image.promise);
  const sharing = send({ type: 'preview-image', authorized: true, meeting });
  await vi.waitFor(() => expect(captureVisibleTab).toHaveBeenCalledWith(8, expect.anything()));
  onActivated.mock.calls[0]?.[0]({ windowId: 8, tabId: meeting.tabId + 1 });
  image.resolve('data:image/jpeg;base64,discarded');
  await expect(sharing).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'submit-image' }),
  );
});

it('keeps a screenshot local until the same popup confirms it', async () => {
  const { send, captureVisibleTab } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: { ...initialStatus(true), vision: 'ready', visionGrant: 'fixture-grant' },
  });
  captureVisibleTab.mockResolvedValue('data:image/jpeg;base64,c3ludGhldGlj');
  const preview = await send({ type: 'preview-image', authorized: true, meeting });
  expect(preview).toMatchObject({
    ok: true,
    preview: { url: expect.stringMatching(/^data:image/) },
  });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'submit-image' }),
  );
  if (!preview.ok || !preview.preview) throw new Error('Preview missing');
  const confirm = { type: 'share-image', previewId: preview.preview.id } as const;
  await expect(send(confirm, 'unrelated-popup')).resolves.toMatchObject({ ok: false });
  await expect(send(confirm)).resolves.toMatchObject({ ok: true });
  expect(messaging.workerCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'submit-image',
      activation: 'fixture-grant',
      meeting,
    }),
  );
  await expect(send(confirm)).resolves.toMatchObject({ ok: false });
});

it('dispatches the master command by lifecycle state', async () => {
  const { onCommand } = await setup();
  const listener = onCommand.mock.calls[0]?.[0];
  listener('other-command');
  expect(messaging.workerCommand).not.toHaveBeenCalled();
  listener('assistant-toggle');
  await vi.waitFor(() => expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'create' }));
});

it('pauses without requesting another stream and suppresses repeated commands', async () => {
  const { onCommand, getMediaStreamId } = await setup();
  const listener = onCommand.mock.calls[0]?.[0];
  const status = { ...initialStatus(true), phase: 'ready', viewerMode: 'live' };
  messaging.workerCommand.mockResolvedValue({ ok: true, status });
  listener('assistant-toggle');
  listener('assistant-toggle');
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'control',
      action: { type: 'pause' },
    }),
  );
  expect(
    messaging.workerCommand.mock.calls.filter(([command]) => command.type === 'control'),
  ).toHaveLength(1);
  expect(getMediaStreamId).not.toHaveBeenCalled();
});

it('does not start or authorize an individual source while paused', async () => {
  const { onCommand, getMediaStreamId } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: {
      ...initialStatus(true),
      phase: 'ready',
      viewerMode: 'live',
      controls: { paused: { audio: true, vision: true } },
    },
  });
  const listener = onCommand.mock.calls[0]?.[0];
  listener('audio-toggle');
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'analysis-notice',
      message: 'Resume the session before changing capture.',
    }),
  );
  expect(getMediaStreamId).not.toHaveBeenCalled();
});

it.each([
  ['audio-toggle', 'audio'],
  ['video-toggle', 'vision'],
] as const)('dispatches %s to its own active input only', async (shortcut, type) => {
  const { onCommand, getMediaStreamId } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: {
      ...initialStatus(true),
      phase: 'ready',
      viewerMode: 'live',
      controls: { audio: 'active', vision: 'active' },
    },
  });
  onCommand.mock.calls[0]?.[0](shortcut);
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'control',
      action: { type, enabled: false },
    }),
  );
  expect(
    messaging.workerCommand.mock.calls.filter(([command]) => command.type === 'control'),
  ).toHaveLength(1);
  expect(getMediaStreamId).not.toHaveBeenCalled();
});

it('restricts selection menu visibility and sends the current approved document selection', async () => {
  const { onInstalled, onMenuClick, createMenu, executeScript } = await setup();
  onInstalled.mock.calls[0]?.[0]();
  const menu = createMenu.mock.calls[0]?.[0];
  expect(menu).toMatchObject({
    contexts: ['selection'],
    documentUrlPatterns: expect.arrayContaining(['https://meet.google.com/*']),
  });
  expect(menu.documentUrlPatterns).not.toContain('<all_urls>');
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: { ...initialStatus(true), phase: 'ready', session: 'session', analysisAllowed: true },
  });
  const text = 'function f() {\n  return 1;\n}';
  executeScript.mockImplementation(async (details) => [
    {
      result: details?.args?.length === 2 ? text : meeting.url,
      documentId: meeting.documentId,
    },
  ]);
  const click = onMenuClick.mock.calls[0]?.[0];
  click({ menuItemId: menu.id, editable: true }, { id: meeting.tabId, url: meeting.url });
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'analysis-notice',
      message: 'Unsupported selection. Select text outside editable fields.',
    }),
  );
  expect(executeScript).not.toHaveBeenCalled();
  click({ menuItemId: menu.id, pageUrl: meeting.url }, { id: meeting.tabId, url: meeting.url });
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'analysis-selection',
      text,
      session: 'session',
    }),
  );
});

it.each([
  [
    'chrome://settings',
    meeting.url,
    'Unsupported webpage. Switch to an eligible, approved webpage.',
  ],
  [
    'https://meet.google.com/xyz-abcd-efg',
    meeting.url,
    'The approved tab changed. Return to the approved source or authorize another.',
  ],
])(
  'shows specific context-menu feedback for %s without collecting input',
  async (url, pageUrl, message) => {
    const { onMenuClick, executeScript } = await setup();
    const click = onMenuClick.mock.calls[0]?.[0];
    click({ menuItemId: 'shadow-mind-analyze-selection', pageUrl }, { id: meeting.tabId, url });
    await vi.waitFor(() =>
      expect(chrome.action.setTitle).toHaveBeenLastCalledWith({
        title: 'Shadow Mind · ' + message,
      }),
    );
    expect(messaging.workerCommand).toHaveBeenCalledWith({ type: 'analysis-notice', message });
    expect(executeScript).not.toHaveBeenCalled();
  },
);

it('captures a visible screenshot without a running video stream and drops it on navigation', async () => {
  const { send, captureVisibleTab, onUpdated } = await setup();
  const status = {
    ...initialStatus(true),
    phase: 'ready',
    session: 'session',
    analysisAllowed: true,
    vision: 'off',
  };
  messaging.workerCommand.mockResolvedValue({ ok: true, status });
  const rawCapture = Promise.withResolvers<string>();
  captureVisibleTab.mockReturnValueOnce(rawCapture.promise);
  const interrupted = send({ type: 'analyze-visible' });
  await vi.waitFor(() => expect(captureVisibleTab).toHaveBeenCalledOnce());
  onUpdated.mock.calls[0]?.[0](meeting.tabId, { status: 'loading' });
  rawCapture.resolve('data:image/jpeg;base64,c3ludGhldGlj');
  await expect(interrupted).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'analysis-image' }),
  );
  captureVisibleTab.mockResolvedValue('data:image/jpeg;base64,c3ludGhldGlj');
  await expect(send({ type: 'analyze-visible' })).resolves.toMatchObject({ ok: true });
  expect(messaging.workerCommand).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'analysis-image',
      session: 'session',
      frame: { mimeType: 'image/jpeg', data: 'c3ludGhldGlj' },
    }),
  );
});

it('lets the master shortcut pause while screenshot capture is still in progress', async () => {
  const { captureVisibleTab, onCommand } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: { ...initialStatus(true), phase: 'ready', session: 'session', analysisAllowed: true },
  });
  const image = Promise.withResolvers<string>();
  captureVisibleTab.mockReturnValueOnce(image.promise);
  const command = onCommand.mock.calls[0]?.[0];
  command('capture-and-answer');
  await vi.waitFor(() => expect(captureVisibleTab).toHaveBeenCalledOnce());
  command('assistant-toggle');
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'control',
      action: { type: 'pause' },
    }),
  );
  image.resolve('data:image/jpeg;base64,c3ludGhldGlj');
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'analysis-notice',
      message: 'The approved tab changed.',
    }),
  );
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'analysis-image' }),
  );
});

it('discards a managed media grant if the approved document changes during authorization', async () => {
  const { send, executeScript, getMediaStreamId } = await setup();
  messaging.workerCommand.mockImplementation(async (command: { type: string }) => ({
    ok: true,
    status: initialStatus(true),
    ...(command.type === 'prepare-live' && { inputs: { audio: true, vision: true } }),
  }));
  const start = send({ type: 'authorize-live', meeting, authorized: true, input: 'vision' });
  await vi.waitFor(() => expect(getMediaStreamId).toHaveBeenCalledOnce());
  executeScript.mockResolvedValue([{ result: meeting.url, documentId: 'reloaded' }]);
  getMediaStreamId.mock.calls[0]?.[1]('stale-stream');

  await expect(start).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'start-live' }),
  );
  expect(messaging.workerCommand).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'cancel-live' }),
  );
});

it('reports when the browser cannot open the popup for Focus Ask AI', async () => {
  const { onCommand } = await setup();
  messaging.workerCommand.mockResolvedValue({
    ok: true,
    status: { ...initialStatus(true), phase: 'ready', session: 'session' },
  });
  vi.mocked(chrome.action.openPopup).mockRejectedValueOnce(new Error('Popup unavailable'));
  onCommand.mock.calls[0]?.[0]('focus-ask');
  await vi.waitFor(() =>
    expect(messaging.workerCommand).toHaveBeenCalledWith({
      type: 'analysis-notice',
      message: 'Open the toolbar popup to focus Ask AI.',
    }),
  );
});

it.each([
  ['generate-answer', { type: 'ask-shortcut', operation: 'generate', session: 'session' }],
  ['regenerate-answer', { type: 'ask-shortcut', operation: 'regenerate', session: 'session' }],
  ['stop-generation', { type: 'ask-shortcut', operation: 'stop', session: 'session' }],
  ['focus-ask', { type: 'ask-focus' }],
] as const)(
  'dispatches the Phase 4 command %s through the current session',
  async (shortcut, expected) => {
    const { onCommand } = await setup();
    messaging.workerCommand.mockResolvedValue({
      ok: true,
      status: { ...initialStatus(true), phase: 'ready', session: 'session' },
    });
    onCommand.mock.calls[0]?.[0](shortcut);
    await vi.waitFor(() => expect(messaging.workerCommand).toHaveBeenCalledWith(expected));
  },
);
