import { LIMITS } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { base64 } from './audio-processor';
import { stopStream } from './tab-capture';

export type FrameMask = { x: number; y: number; width: number; height: number };

export class LiveVideo {
  #video: HTMLVideoElement | null = null;
  #stream: MediaStream | null = null;

  async start(stream: MediaStream, ended: () => void): Promise<void> {
    this.stop();
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = stream;
    this.#video = video;
    this.#stream = stream;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error('No video track');
      track.addEventListener(
        'ended',
        () => {
          if (this.#video === video) ended();
        },
        { once: true },
      );
      await Promise.race([
        video.play(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Video timed out')), 3000);
        }),
      ]);
      if (this.#video !== video || track.readyState !== 'live') throw new Error('Video stopped');
    } catch (error) {
      if (this.#video === video) this.stop();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  async frame(mask?: FrameMask): Promise<VisualFrame> {
    const video = this.#video;
    const track = this.#stream?.getVideoTracks()[0];
    if (
      !video?.videoWidth ||
      !video.videoHeight ||
      video.readyState < 2 ||
      track?.readyState !== 'live'
    )
      throw new Error('No frame available');
    const scale = Math.min(
      1,
      LIMITS.maxFrameWidth / video.videoWidth,
      LIMITS.maxFrameHeight / video.videoHeight,
    );
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.floor(video.videoWidth * scale)),
      Math.max(1, Math.floor(video.videoHeight * scale)),
    );
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (mask) {
      context.fillStyle = '#10151b';
      const left = Math.floor(mask.x * canvas.width);
      const top = Math.floor(mask.y * canvas.height);
      const right = Math.ceil((mask.x + mask.width) * canvas.width);
      const bottom = Math.ceil((mask.y + mask.height) * canvas.height);
      context.fillRect(left, top, right - left, bottom - top);
    }
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.74 });
    if (
      this.#video !== video ||
      !blob.size ||
      blob.size > LIMITS.maxFrameBytes ||
      blob.type !== 'image/jpeg'
    )
      throw new Error('Frame unavailable');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    try {
      if (this.#video !== video || track.readyState !== 'live') throw new Error('Frame cancelled');
      return { mimeType: 'image/jpeg', data: base64(bytes) };
    } finally {
      bytes.fill(0);
    }
  }

  stop(): void {
    const video = this.#video;
    this.#video = null;
    stopStream(this.#stream);
    this.#stream = null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }
}
