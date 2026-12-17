import { afterEach, expect, it, vi } from 'vitest';
import { maxAttachments } from '@shadow-mind/shared';
import { ScreenshotQueue } from '../session/screenshot-queue';

const image = { mimeType: 'image/jpeg', data: 'c2NyZWVu' } as const;
const thumb = 'data:image/jpeg;base64,dGh1bWI=';
afterEach(() => vi.useRealTimers());

it('limits attachments and removes either a selected image or the whole queue', async () => {
  const queue = new ScreenshotQueue(vi.fn());
  try {
    for (let index = 0; index < maxAttachments; index++) queue.add(image, thumb);
    const first = queue.items[0]!.id;
    expect(() => queue.add(image, thumb)).toThrow('Remove an attachment');
    expect(await queue.frame(first)).toEqual(image);
    const preview = queue.frame(first);
    queue.remove([first]);
    expect(await preview).toBeUndefined();
    expect(queue.items).toHaveLength(maxAttachments - 1);
  } finally {
    queue.remove();
  }
  expect(queue.items).toEqual([]);
});

it('expires screenshots without an open popup', async () => {
  vi.useFakeTimers();
  const changed = vi.fn();
  const queue = new ScreenshotQueue(changed);
  queue.add(image, thumb);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(queue.items).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(2);
});
