import { afterEach, expect, it, vi } from 'vitest';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

const messaging = vi.hoisted(() => ({ workerCommand: vi.fn(), ensureOffscreen: vi.fn() }));
vi.mock('../lib/messaging', () => messaging);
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
  const executeScript = vi.fn(async () => [{ result: url, documentId: meeting.documentId }]);
  const query = vi.fn(async () => [{ id: meeting.tabId, url }]);
  messaging.ensureOffscreen.mockReset().mockResolvedValue(undefined);
  messaging.workerCommand.mockReset().mockResolvedValue({ ok: true, status: initialStatus(true) });
  vi.stubEnv('VITE_ENABLE_MEDIA', 'true');
  vi.stubGlobal('defineBackground', (setup: () => void) => setup);
  vi.stubGlobal('chrome', {
    runtime: { id, getURL: extensionUrl, onMessage: { addListener: listeners } },
    tabs: { query, onUpdated: { addListener: onUpdated }, onRemoved: { addListener: vi.fn() } },
    scripting: { executeScript },
    tabCapture: { getMediaStreamId, onStatusChanged: { addListener: vi.fn() } },
  });
  const { default: background } = await import('../entrypoints/background');
  (background as unknown as () => void)();
  const send = (command: PopupCommand) =>
    new Promise<Reply>((resolve) => {
      listeners.mock.calls[0]?.[0](
        { target: 'worker', command },
        { id, url: extensionUrl('popup.html') },
        resolve,
      );
    });
  return { send, query, executeScript, getMediaStreamId, onUpdated };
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
