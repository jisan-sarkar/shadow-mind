import sharp from 'sharp';
import { pcmToWav } from '../inputs/transcription.js';
import type { PipelineProviders } from '../inputs/input-pipeline.js';
import { providerError } from '../providers/provider-failure.js';
import type { GenerationInput, LanguageProvider, ProviderCapability } from '../providers/types.js';

const outputSchema = {
  type: 'object',
  properties: { word: { type: 'string' } },
  required: ['word'],
  additionalProperties: false,
};

async function collect(provider: LanguageProvider, input: GenerationInput, signal: AbortSignal) {
  let text = '';
  for await (const chunk of provider.stream(input, signal)) {
    text += chunk;
    if (text.length > 4096) throw providerError('model-unavailable');
  }
  if (!text.trim()) throw providerError('model-unavailable');
  return text;
}

function wordResult(result: string, word: string) {
  try {
    return (JSON.parse(result) as { word?: unknown })?.word === word;
  } catch {
    return false;
  }
}

function syntheticTone() {
  const sampleRate = 16000;
  const pcm = Buffer.alloc(sampleRate * 2);
  for (let i = 0; i < sampleRate / 2; i++)
    pcm.writeInt16LE(Math.round(Math.sin((i * Math.PI * 2 * 440) / sampleRate) * 500), i * 2);
  return pcmToWav(pcm);
}

const input = {
  system: 'Follow the verification request.',
  requireComplete: true,
  maxOutputTokens: 96,
} as const;

export async function verifyCapability(
  providers: PipelineProviders,
  capability: ProviderCapability,
  signal: AbortSignal,
) {
  if (capability === 'audio') {
    if (!providers.speech) throw providerError('disabled-capability');
    const wav = syntheticTone();
    try {
      await providers.speech.transcribe(wav, signal);
    } finally {
      wav.fill(0);
    }
    return;
  }

  const text = providers.liveLanguage ?? providers.language;
  if (!text) throw providerError('missing-configuration');
  const provider = capability === 'vision' ? (providers.image ?? text) : text;
  if (capability === 'vision' && !providers.vision) throw providerError('disabled-capability');
  const image =
    capability === 'vision'
      ? {
          mimeType: 'image/jpeg' as const,
          data: (
            await sharp({
              create: { width: 96, height: 96, channels: 3, background: '#ff0000' },
            })
              .jpeg()
              .toBuffer()
          ).toString('base64'),
        }
      : undefined;
  const prompt = image
    ? 'Return a JSON object with word set to the basic color of the image, in lowercase English.'
    : 'Return a JSON object with word set to ready.';
  if (
    !wordResult(
      await collect(
        provider,
        {
          ...input,
          text: prompt,
          json: true,
          outputSchema,
          ...(image && { image }),
        },
        signal,
      ),
      image ? 'red' : 'ready',
    )
  )
    throw providerError('model-unavailable');

  // Test the streaming endpoint as well as the structured-output endpoint.
  await collect(
    provider,
    {
      ...input,
      text: image ? 'Name the color in one word.' : 'Reply with the single word ready.',
      ...(image && { image }),
    },
    signal,
  );
}

export async function verifyProviders(providers: PipelineProviders, signal: AbortSignal) {
  await verifyCapability(providers, 'language', signal);
  if (providers.vision) await verifyCapability(providers, 'vision', signal);
  if (providers.speech) await verifyCapability(providers, 'audio', signal);
}
