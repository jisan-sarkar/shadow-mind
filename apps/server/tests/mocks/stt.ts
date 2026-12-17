import type { SpeechProvider } from '../../src/providers/types.js';

export class MockSpeechProvider implements SpeechProvider {
  calls = 0;
  async transcribe(_wav: Uint8Array, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    this.calls++;
    return 'Synthetic transcript';
  }
}
