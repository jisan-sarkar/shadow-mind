import type { PersonalProvider } from '@shadow-mind/shared';
import type { ServerConfig } from '../config.js';
import { AppError } from '../lib/errors.js';
import { protectCapabilities } from '../providers/capability-check.js';
import { providerCatalog } from './provider-catalog.js';

export function personalProviders(config: ServerConfig, settings: PersonalProvider) {
  const policy = config.aiPolicy;
  if (!policy.enabled) throw new AppError('FORBIDDEN');
  const language = providerCatalog.language(settings.primary, settings.key, policy.timeoutMs, settings.model);
  const speech = settings.primary === 'claude' ? settings.speech : settings.primary;
  const speechKey = settings.primary === 'claude' ? settings.speechKey : settings.key;
  return protectCapabilities({
    language,
    image: policy.vision ? language : null,
    speech: policy.media && speech && speechKey ? providerCatalog.speech(speech, speechKey, policy.timeoutMs) : null,
    media: policy.media,
    vision: policy.vision,
    live: policy.live,
  });
}
