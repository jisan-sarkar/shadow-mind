import { afterEach, expect, it, vi } from 'vitest';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

const messaging = vi.hoisted(() => ({ workerCommand: vi.fn(), ensureOffscreen: vi.fn() }));
vi.mock('../lib/messaging', () => messaging);
vi.mock('../capture/visible-frame', () => ({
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
  const executeScript = vi.fn(async () => [{ result: url, documentId: meeting.documentId }]);
  const query = vi.fn(async () => [{ id: meeting.tabId, url, windowId: 8 }]);
  messaging.ensureOffscreen.mockReset().mockResolvedValue(undefined);
  messaging.workerCommand.mockReset().mockResolvedValue({ ok: true, status: initialStatus(true) });
  vi.stubEnv('VITE_ENABLE_MEDIA', 'true');
  vi.stubGlobal('defineBackground', (setup: () => void) => setup);
  vi.stubGlobal('chrome', {
    runtime: { id, getURL: extensionUrl, onMessage: { addListener: listeners } },
    tabs: {
      query,
      captureVisibleTab,
      onActivated: { addListener: onActivated },
      onUpdated: { addListener: onUpdated },
      onRemoved: { addListener: vi.fn() },
    },
    action: { setBadgeText: vi.fn().mockResolvedValue(undefined) },
    scripting: { executeScript },
    tabCapture: { getMediaStreamId, onStatusChanged: { addListener: vi.fn() } },
  });
  const { default: background } = await import('../entrypoints/background');
  (background as unknown as () => void)();
  const send = (command: PopupCommand, documentId = 'popup-document') =>
    new Promise<Reply>((resolve) => {
      listeners.mock.calls[0]?.[0](
        { target: 'worker', command },
        { id, url: extensionUrl('popup.html'), documentId },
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
