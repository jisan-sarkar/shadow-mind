import { LIMITS } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { base64 } from './audio-processor';

export async function normalizeVisibleFrame(url: string): Promise<VisualFrame> {
  if (!url.startsWith('data:image/jpeg;base64,') || url.length > 8 * 1024 * 1024)
    throw new Error('Screenshot too large or unavailable');
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  try {
    const scale = Math.min(1, 1280 / bitmap.width, 720 / bitmap.height);
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.floor(bitmap.width * scale)),
      Math.max(1, Math.floor(bitmap.height * scale)),
    );
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Screenshot processing unavailable');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const image = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.78 });
    if (!image.size || image.size > LIMITS.maxFrameBytes || image.type !== 'image/jpeg')
      throw new Error('Screenshot too large or unavailable');
    return { mimeType: 'image/jpeg', data: base64(new Uint8Array(await image.arrayBuffer())) };
  } finally {
    bitmap.close();
  }
}
