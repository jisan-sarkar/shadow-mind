import sharp from 'sharp';
import { LIMITS } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';
import type { ImageContext } from '../providers/types.js';

export async function validateFrame(
  frame: VisualFrame,
  withSignature = false,
): Promise<ImageContext> {
  const bytes = Buffer.from(frame.data, 'base64');
  try {
    if (!bytes.length || bytes.length > LIMITS.maxFrameBytes)
      throw new AppError('PAYLOAD_TOO_LARGE');
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (frame.mimeType === 'image/jpeg' ? !jpeg : !png) throw new AppError('INVALID_MESSAGE');
    const image = sharp(bytes, {
      limitInputPixels: LIMITS.maxFrameWidth * LIMITS.maxFrameHeight,
      failOn: 'warning',
      animated: false,
    });
    const meta = await image.metadata();
    if (
      meta.format !== (jpeg ? 'jpeg' : 'png') ||
      !meta.width ||
      !meta.height ||
      meta.width > LIMITS.maxFrameWidth ||
      meta.height > LIMITS.maxFrameHeight ||
      (meta.pages ?? 1) !== 1
    )
      throw new AppError('INVALID_MESSAGE');
    // Decode and re-encode; no metadata, arbitrary URLs or original bytes forwarded.
    const encoded = await image.flatten({ background: '#ffffff' }).jpeg({ quality: 75 }).toBuffer();
    if (encoded.length > LIMITS.maxFrameBytes) throw new AppError('PAYLOAD_TOO_LARGE');
    const signature = withSignature
      ? await sharp(encoded).resize(32, 18, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer()
      : undefined;
    return {
      mimeType: 'image/jpeg',
      data: encoded.toString('base64'),
      ...(signature && { signature }),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('INVALID_MESSAGE');
  } finally {
    bytes.fill(0);
  }
}

export function visuallySimilar(left?: Uint8Array, right?: Uint8Array): boolean {
  if (!left?.length || !right || left.length !== right.length) return false;
  let total = 0;
  let changed = 0;
  for (let index = 0; index < left.length; index++) {
    const difference = Math.abs(left[index]! - right[index]!);
    if (difference > 22) return false;
    total += difference;
    if (difference >= 12) changed++;
  }
  // Keep small but meaningful edits while allowing codec drift and cursor pixels.
  return total / left.length <= 0.9 && changed <= 2;
}
