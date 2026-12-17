import type { LanguageProvider, GenerationInput } from '../../src/providers/types.js';

export class MockLanguageProvider implements LanguageProvider {
  readonly calls: GenerationInput[] = [];
  constructor(private readonly chunks: readonly string[] = ['Synthetic ', 'feedback.']) {}
  async *stream(input: GenerationInput, signal: AbortSignal): AsyncGenerator<string> {
    this.calls.push(input);
    for (const chunk of this.chunks) {
      signal.throwIfAborted();
      yield chunk;
    }
  }
}
