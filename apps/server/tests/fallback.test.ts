import { expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { languageFallback, speechFallback } from '../src/providers/fallback.js';

const request = { system: 'Synthetic instruction', text: 'Synthetic question' };

it('preserves the language hint when falling back after a transient speech failure', async () => {
  const primary = { transcribe: vi.fn().mockRejectedValue(new AppError('RATE_LIMITED')) };
  const secondary = { transcribe: vi.fn().mockResolvedValue('Synthetic result') };
  const provider = speechFallback(primary, secondary, 1000);
  const wav = new Uint8Array(4);
  await expect(provider.transcribe(wav, new AbortController().signal, 'bn')).resolves.toBe(
    'Synthetic result',
  );
  expect(primary.transcribe).toHaveBeenCalledWith(wav, expect.any(AbortSignal), 'bn');
  expect(secondary.transcribe).toHaveBeenCalledWith(wav, expect.any(AbortSignal), 'bn');
});

it.each([false, true])(
  'only switches language providers before streaming starts (%s)',
  async (partial) => {
    const primary = {
      async *stream() {
        if (partial) yield 'Primary text';
        throw new AppError('PROVIDER_UNAVAILABLE');
      },
    };
    const secondary = {
      stream: vi.fn(async function* () {
        yield 'Secondary text';
      }),
    };
    const output: string[] = [];
    const read = async () => {
      const provider = languageFallback(primary, secondary, 1000);
      for await (const chunk of provider.stream(request, new AbortController().signal))
        output.push(chunk);
    };
    if (partial) {
      await expect(read()).rejects.toThrow('PROVIDER_UNAVAILABLE');
      expect(output).toEqual(['Primary text']);
      expect(secondary.stream).not.toHaveBeenCalled();
    } else {
      await read();
      expect(output).toEqual(['Secondary text']);
      expect(secondary.stream).toHaveBeenCalledOnce();
    }
  },
);
