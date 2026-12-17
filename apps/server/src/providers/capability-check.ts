import { AppError } from '../lib/errors.js';
import { verifyCapability } from '../settings/verify-provider.js';
import { providerError, providerFailure } from './provider-failure.js';
import type { PipelineProviders, ProviderCapability } from './types.js';

const verifiedForMs = 5 * 60_000;
const retryAfterMs = 10_000;
const deadlineMs = 8_000;
let running = 0;

type Entry = { expires: number; checked: Promise<void> };

export function protectCapabilities(
  bundle: PipelineProviders,
  recentlyVerified = false,
  probe = verifyCapability,
): PipelineProviders {
  if (bundle.validateCapability) return bundle;
  const checks = new Map<ProviderCapability, Entry>();
  if (recentlyVerified) {
    for (const capability of [
      'language',
      ...(bundle.speech ? ['audio'] : []),
      ...(bundle.vision ? ['vision'] : []),
    ] as ProviderCapability[]) {
      checks.set(capability, { expires: Date.now() + verifiedForMs, checked: Promise.resolve() });
    }
  }
  return Object.freeze({
    ...bundle,
    validateCapability(capability: ProviderCapability) {
      const previous = checks.get(capability);
      if (previous && previous.expires > Date.now()) return previous.checked;
      if (running >= 4) return Promise.reject(new AppError('BACKPRESSURE'));
      running++;
      const entry: Entry = {
        expires: Infinity,
        checked: Promise.resolve()
          .then(() => probe(bundle, capability, AbortSignal.timeout(deadlineMs)))
          .then(() => {
            entry.expires = Date.now() + verifiedForMs;
          })
          .catch((error: unknown) => {
            entry.expires = Date.now() + retryAfterMs;
            throw providerError(providerFailure(error));
          })
          .finally(() => {
            running--;
          }),
      };
      checks.set(capability, entry);
      return entry.checked;
    },
    invalidateCapability(capability: ProviderCapability) {
      const entry = checks.get(capability);
      if (entry?.expires !== Infinity) checks.delete(capability);
    },
  });
}
