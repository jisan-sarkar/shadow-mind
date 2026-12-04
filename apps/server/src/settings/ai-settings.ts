import { protectCapabilities } from '../providers/capability-check.js';
import { aiProviders } from '@shadow-mind/shared';
import type {
  AiProvider,
  AiSettings,
  AiSettingsCommand,
  SpeechProviderId,
} from '@shadow-mind/shared';
import type { ServerConfig } from '../config.js';
import type { PipelineProviders } from '../inputs/input-pipeline.js';
import { AppError } from '../lib/errors.js';
import { identifyProvider, providerCatalog } from './provider-catalog.js';
import { SecretStore } from './secret-store.js';
import type { Secrets } from './secret-store.js';
import { verifyProviders } from './verify-provider.js';

const unavailable: PipelineProviders = Object.freeze({
  language: null,
  speech: null,
  media: false,
  vision: false,
});

export class SettingsError extends Error {
  constructor(
    readonly reason:
      'missing-key' | 'conflict' | 'busy' | 'storage' | 'disabled' | 'endpoint-not-allowed',
  ) {
    super(reason);
  }
}

export class AiConfiguration {
  #state: Secrets = { revision: 0, credentials: {} };
  #current: PipelineProviders;
  #store: SecretStore | undefined;
  #broken = false;
  #changing = false;

  constructor(
    private readonly config: ServerConfig,
    private readonly environment: PipelineProviders,
    private readonly verify = verifyProviders,
    private readonly environmentWithoutFallback?: (config: ServerConfig) => PipelineProviders,
  ) {
    this.#current = environment;
    if (!config.managed) return;
    this.#store = new SecretStore(config.managed.path, config.managed.key!);
    try {
      this.#state = this.#store.load();
      const bundle = this.#resolve(this.#state);
      this.#current = bundle === this.environment ? bundle : protectCapabilities(bundle);
    } catch {
      this.#broken = true;
      this.#current = { ...unavailable, configurationIssue: 'configuration-unavailable' };
    }
  }

  get current(): PipelineProviders {
    return this.#current;
  }

  capabilities() {
    const { language, speech, vision, media, live } = this.#current;
    return {
      configuration:
        this.#broken || this.#current.configurationIssue === 'configuration-unavailable'
          ? ('unavailable' as const)
          : !this.config.aiPolicy.enabled && !language
            ? ('disabled' as const)
            : language
              ? ('configured' as const)
              : ('missing' as const),
      settingsEnabled: Boolean(this.#store),
      language: Boolean(language),
      captions: Boolean(language && media && live),
      audio: Boolean(language && media && live && speech),
      vision: Boolean(language && media && live && vision),
    };
  }

  #environmentPrimary() {
    return this.config.ai ? identifyProvider(this.config.ai.baseUrl) : undefined;
  }

  #environmentKey(provider: AiProvider) {
    return this.config.environmentKeys.find((entry) => identifyProvider(entry.baseUrl) === provider)
      ?.apiKey;
  }

  #key(state: Secrets, provider: AiProvider) {
    if (state.credentials[provider] !== undefined) return state.credentials[provider];
    return state.purged ? undefined : this.#environmentKey(provider);
  }

  #speech(state: Secrets, primary: AiProvider | undefined): SpeechProviderId | null {
    if (!primary || state.endpoint) return null;
    if (primary !== 'claude') return primary;
    if (state.speech !== undefined) return state.speech;
    if (!state.purged && this.config.ai?.fallback?.sttModel) {
      const candidate = identifyProvider(this.config.ai.fallback.baseUrl);
      if (candidate && candidate !== 'claude') return candidate;
    }
    return null;
  }

  #primary(state: Secrets) {
    return state.primary ?? (state.purged ? undefined : this.#environmentPrimary());
  }

  #customKey(state: Secrets, endpoint: string) {
    return state.custom?.endpoint === endpoint ? state.custom.key : undefined;
  }

  snapshot(): AiSettings {
    const state = this.#state;
    const primary = this.#primary(state);
    return {
      revision: state.revision,
      source: state.primary
        ? 'saved'
        : !state.purged && this.environment.language
          ? 'environment'
          : 'none',
      primary: primary ?? null,
      speech: this.#speech(state, primary),
      model: state.primary
        ? (state.model ?? providerCatalog.defaultModel(state.primary))
        : state.purged
          ? null
          : (this.config.ai?.llmModel ?? null),
      ...(state.endpoint && { endpoint: state.endpoint }),
      ...(this.config.customEndpoint && {
        custom: {
          endpoint: this.config.customEndpoint,
          credential: this.#customKey(state, this.config.customEndpoint) ? 'saved' : 'missing',
        },
      }),
      credentials: Object.fromEntries(
        aiProviders.map((provider) => [
          provider,
          state.credentials[provider] === null
            ? 'removed'
            : state.credentials[provider]
              ? 'saved'
              : this.#key(state, provider)
                ? 'environment'
                : 'missing',
        ]),
      ) as AiSettings['credentials'],
      capabilities: this.capabilities(),
    };
  }

  #resolve(state: Secrets, selected?: AiProvider, check = false): PipelineProviders {
    const primary = selected ?? this.#primary(state);
    if (
      !state.primary &&
      !selected &&
      !state.purged &&
      (!primary || state.credentials[primary] === undefined)
    ) {
      const legacy = this.config.ai;
      const fallback = legacy?.fallback && identifyProvider(legacy.fallback.baseUrl);
      if (legacy && fallback && state.credentials[fallback] === null) {
        const config = { ...this.config, ai: { ...legacy, fallback: null } };
        return this.environmentWithoutFallback?.(config) ?? this.environment;
      }
      return this.environment;
    }
    if (!primary) return unavailable;
    if (state.endpoint && state.endpoint !== this.config.customEndpoint) {
      if (check) throw new SettingsError('endpoint-not-allowed');
      return { ...unavailable, configurationIssue: 'configuration-unavailable' };
    }
    const key = state.endpoint ? this.#customKey(state, state.endpoint) : this.#key(state, primary);
    if (!key) {
      if (check) throw new SettingsError('missing-key');
      return unavailable;
    }
    const policy = this.config.aiPolicy;
    if (!check && !policy.enabled)
      return { ...unavailable, configurationIssue: 'disabled-capability' };
    const speech = this.#speech(state, primary);
    const speechKey = speech && this.#key(state, speech);
    if (check && speech && speech !== primary && !speechKey) throw new SettingsError('missing-key');
    const language = providerCatalog.language(
      primary,
      key,
      policy.timeoutMs,
      state.model,
      state.endpoint,
    );
    return Object.freeze({
      language,
      image: policy.vision ? language : null,
      speech:
        speech && speechKey && (policy.media || (check && primary === 'claude'))
          ? providerCatalog.speech(speech, speechKey, policy.timeoutMs)
          : null,
      media: policy.media,
      vision: policy.vision,
      live: policy.live,
    });
  }

  async change(command: AiSettingsCommand, signal: AbortSignal, idle: () => boolean) {
    if (!this.#store) throw new SettingsError('disabled');
    if (this.#broken) throw new SettingsError('storage');
    if (command.revision !== this.#state.revision) throw new SettingsError('conflict');
    if (this.#changing || (command.action === 'purge' && !idle())) throw new SettingsError('busy');
    this.#changing = true;
    try {
      let next = structuredClone(this.#state);
      switch (command.action) {
        case 'save':
        case 'test': {
          if (command.primary !== 'claude' && (command.speech || command.speechKey))
            throw new AppError('INVALID_MESSAGE');
          if (command.speechKey && !command.speech) throw new AppError('INVALID_MESSAGE');
          next.primary = command.primary;
          if (command.primary === 'claude') next.speech = command.speech;
          delete next.model;
          delete next.endpoint;
          if (command.model) next.model = command.model;
          if (command.endpoint) {
            if (command.primary !== 'openai' || command.endpoint !== this.config.customEndpoint)
              throw new SettingsError('endpoint-not-allowed');
            if (!command.model) throw new AppError('INVALID_MESSAGE');
            next.endpoint = command.endpoint;
            if (command.key !== undefined)
              next.custom = { endpoint: command.endpoint, key: command.key };
          } else if (command.key !== undefined) next.credentials[command.primary] = command.key;
          if (command.speech && command.speechKey)
            next.credentials[command.speech] = command.speechKey;
          await this.verify(this.#resolve(next, command.primary, true), signal);
          signal.throwIfAborted();
          if (command.action === 'test') return this.snapshot();
          break;
        }
        case 'remove':
          next.credentials[command.provider] = null;
          break;
        case 'remove-custom':
          delete next.custom;
          break;
        case 'reset':
          next = { revision: next.revision, credentials: {} };
          break;
        case 'purge':
          next = { revision: next.revision, credentials: {}, purged: true };
          break;
      }
      signal.throwIfAborted();
      next.revision++;
      const providers = this.#resolve(next);
      try {
        this.#store.save(next);
      } catch {
        throw new SettingsError('storage');
      }
      this.#state = next;
      this.#current =
        providers === this.environment
          ? providers
          : protectCapabilities(providers, command.action === 'save');
      return this.snapshot();
    } finally {
      this.#changing = false;
    }
  }
}
