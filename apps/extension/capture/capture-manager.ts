import { LIMITS } from '@shadow-mind/shared';
import type { AudioChunk } from '@shadow-mind/shared';
import { audioChunk, audioLevels } from './audio-processor';
import { WORKLET_NAME, WORKLET_PATH } from './audio.worklet';
import { openTabStream, stopStream } from './tab-capture';

export class CaptureManager {
  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #worklet: AudioWorkletNode | null = null;
  #epoch = 0;
  async start(
    input: string | MediaStream,
    submit: (chunk: AudioChunk) => Promise<void>,
    failed: (error?: unknown) => void,
    activity?: (levels: number[]) => void,
  ): Promise<void> {
    this.stop();
    const epoch = this.#epoch;
    const stream = typeof input === 'string' ? await openTabStream(input, 'audio') : input;
    if (epoch !== this.#epoch) {
      stopStream(stream);
      throw new Error('Capture cancelled');
    }
    this.#stream = stream;
    try {
      const context = new AudioContext({ sampleRate: LIMITS.audioSampleRate });
      this.#context = context;
      if (context.sampleRate !== LIMITS.audioSampleRate) throw new Error('Unsupported sample rate');
      await context.audioWorklet.addModule(chrome.runtime.getURL(WORKLET_PATH));
      if (epoch !== this.#epoch) throw new Error('Capture cancelled');
      const source = context.createMediaStreamSource(stream);
      const worklet = new AudioWorkletNode(context, WORKLET_NAME);
      this.#worklet = worklet;
      // Restore tab audio to speakers; the worklet emits silence to avoid duplication.
      source.connect(context.destination);
      source.connect(worklet);
      worklet.connect(context.destination);
      let sequence = 0;
      let sending = false;
      worklet.port.onmessage = (event) => {
        if (epoch !== this.#epoch || !(event.data instanceof Float32Array)) return;
        // Account for every produced chunk so the backend observes dropped audio as a gap.
        const chunkSequence = sequence++;
        if (sending) return;
        sending = true;
        const samples = event.data as Float32Array;
        if (activity) activity(audioLevels(samples));
        void Promise.resolve()
          .then(() => {
            if (epoch !== this.#epoch) return;
            return submit(audioChunk(samples, chunkSequence));
          })
          .catch((error: unknown) => {
            if (epoch === this.#epoch) {
              this.stop();
              failed(error);
            }
          })
          .finally(() => {
            sending = false;
          });
      };
      for (const track of stream.getTracks())
        track.addEventListener(
          'ended',
          () => {
            if (epoch === this.#epoch) {
              this.stop();
              failed();
            }
          },
          { once: true },
        );
      await context.resume();
      if (
        epoch !== this.#epoch ||
        context.state !== 'running' ||
        stream.getTracks().some((track) => track.readyState !== 'live')
      )
        throw new Error('Capture unavailable');
    } catch {
      if (epoch === this.#epoch) this.stop();
      throw new Error('Audio capture failed');
    }
  }
  stop(): void {
    this.#epoch++;
    const worklet = this.#worklet;
    this.#worklet = null;
    const stream = this.#stream;
    this.#stream = null;
    const context = this.#context;
    this.#context = null;
    // Release tracks first, even when audio graph cleanup fails.
    stopStream(stream);
    if (worklet) {
      worklet.port.onmessage = null;
      try {
        worklet.disconnect();
      } catch {
        /* Already disconnected. */
      }
      worklet.port.close();
    }
    if (context && context.state !== 'closed') void context.close().catch(() => {});
  }
}
