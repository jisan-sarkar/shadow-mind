import type { FrameMask } from './live-video';
import { LIMITS } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { screenshotQualities } from '../lib/capture-preferences';
import type { ScreenshotQuality } from '../lib/capture-preferences';
import { base64 } from './audio-processor';

export async function normalizeVisibleFrame(
  url: string,
  maxBytes: number = LIMITS.maxFrameBytes,
  mask?: FrameMask,
  quality: ScreenshotQuality = 'balanced',
): Promise<VisualFrame> {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    maxBytes > LIMITS.maxFrameBytes ||
    !url.startsWith('data:image/jpeg;base64,') ||
    url.length > 8 * 1024 * 1024
  )
    throw new Error('Screenshot too large or unavailable');
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  try {
    const scale = Math.min(
      1,
      LIMITS.maxFrameWidth / bitmap.width,
      LIMITS.maxFrameHeight / bitmap.height,
    );
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.floor(bitmap.width * scale)),
      Math.max(1, Math.floor(bitmap.height * scale)),
    );
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Screenshot processing unavailable');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (mask) {
      context.fillStyle = '#10151b';
      context.fillRect(
        Math.floor(mask.x * canvas.width),
        Math.floor(mask.y * canvas.height),
        Math.ceil(mask.width * canvas.width),
        Math.ceil(mask.height * canvas.height),
      );
    }
    let image = await canvas.convertToBlob({
      type: 'image/jpeg',
      quality: screenshotQualities[quality],
    });
    if (image.size > maxBytes)
      image = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
    if (!image.size || image.size > maxBytes || image.type !== 'image/jpeg')
      throw new Error('Screenshot too large or unavailable');
    return { mimeType: 'image/jpeg', data: base64(new Uint8Array(await image.arrayBuffer())) };
  } finally {
    bitmap.close();
  }
}

export async function screenshotThumbnail(frame: VisualFrame): Promise<string> {
  const bitmap = await createImageBitmap(
    await (await fetch(`data:${frame.mimeType};base64,${frame.data}`)).blob(),
  );
  try {
    const scale = Math.min(1, 150 / bitmap.width, 100 / bitmap.height);
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale)),
    );
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Preview unavailable');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const result = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.66 });
    return `data:image/jpeg;base64,${base64(new Uint8Array(await result.arrayBuffer()))}`;
  } finally {
    bitmap.close();
  }
}
