import { afterEach, expect, it, vi } from 'vitest';
import type { PopupCommand, Reply } from '../lib/messaging';
import { initialStatus } from '../session/session-state';

const messaging = vi.hoisted(() => ({ workerCommand: vi.fn() }));
vi.mock('../lib/messaging', () => messaging);
vi.mock('../lib/offscreen', () => ({ hasOffscreen: async () => true }));

afterEach(() => vi.unstubAllGlobals());

it('ignores a Chrome stream ID returned after the operator presses Pause', async () => {
  const id = 'synthetic-extension';
  const url = (path: string) => `chrome-extension://${id}/${path}`;
  const status = { ...initialStatus(true), phase: 'ready', tabId: 5 };
  messaging.workerCommand.mockResolvedValue({ ok: true, status });
  const listeners = vi.fn();
  const getMediaStreamId = vi.fn();
  vi.stubGlobal('defineBackground', (setup: () => void) => setup);
  vi.stubGlobal('chrome', {
    runtime: { id, getURL: url, onMessage: { addListener: listeners } },
    tabs: {
      query: async () => [{ id: 5, url: 'https://meet.google.com/synthetic' }],
      onUpdated: { addListener: vi.fn() },
      onRemoved: { addListener: vi.fn() },
    },
    tabCapture: { getMediaStreamId, onStatusChanged: { addListener: vi.fn() } },
  });
  const { default: background } = await import('../entrypoints/background');
  (background as unknown as () => void)();
  const listener = listeners.mock.calls[0]?.[0];
  function send(command: PopupCommand) {
    return new Promise<Reply>((resolve) =>
      listener({ target: 'worker', command }, { id, url: url('popup.html') }, resolve),
    );
  }

  const start = send({ type: 'start' });
  await vi.waitFor(() => expect(getMediaStreamId).toHaveBeenCalledOnce());
  await expect(send({ type: 'pause' })).resolves.toMatchObject({ ok: true });
  getMediaStreamId.mock.calls[0]?.[1]('late-synthetic-id');
  await expect(start).resolves.toMatchObject({ ok: false });
  expect(messaging.workerCommand).not.toHaveBeenCalledWith(
    expect.objectContaining({ type: 'start' }),
  );
});
