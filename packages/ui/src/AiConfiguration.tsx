import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { aiModelSchema, aiProviders, aiSettingsCommandSchema } from '@shadow-mind/shared';
import type {
  AiProvider,
  AiSettings,
  AiSettingsCommand,
  SpeechProviderId,
} from '@shadow-mind/shared';
import type { AiSettingsClient } from './ai-settings-client';

const providers = {
  groq: {
    name: 'GroqCloud',
    keys: 'https://console.groq.com/keys',
    description: 'Fast inference for supported open models',
  },
  openai: {
    name: 'OpenAI',
    keys: 'https://platform.openai.com/api-keys',
    description: 'GPT models and multimodal AI',
  },
  gemini: {
    name: 'Google Gemini',
    keys: 'https://aistudio.google.com/app/apikey',
    description: 'Gemini models from Google AI Studio',
  },
  claude: {
    name: 'Anthropic Claude',
    keys: 'https://platform.claude.com/settings/keys',
    description: 'Claude models with optional speech routing',
  },
};
const credentialLabels = {
  saved: 'Key saved on the backend',
  environment: 'Key available from the backend environment',
  removed: 'Key removed. Reset to use the environment key again.',
  missing: 'No key configured',
};

function ProviderKey({
  provider,
  status,
  value,
  onChange,
  disabled,
  custom,
}: {
  provider: AiProvider;
  status: AiSettings['credentials'][AiProvider];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  custom?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { name, keys } = providers[provider];
  const label = custom ? 'Custom endpoint' : name;
  return (
    <div className="field">
      <label htmlFor={`key-${provider}`}>{label} API key</label>
      <div className="key-field">
        <input
          id={`key-${provider}`}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          maxLength={4096}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-describedby={`status-${provider}`}
          placeholder={availableKey(status) ? 'Enter a replacement key' : 'Enter API key'}
        />
        <button
          type="button"
          disabled={!value || disabled}
          aria-pressed={visible}
          aria-label={`${visible ? 'Hide' : 'Show'} ${label} API key`}
          onClick={() => setVisible(!visible)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      <div className="key-meta">
        <span id={`status-${provider}`}>{credentialLabels[status]}</span>
        {!custom && (
          <a href={keys} target="_blank" rel="noreferrer">
            Get {name} API key
          </a>
        )}
      </div>
    </div>
  );
}

function availableKey(status: AiSettings['credentials'][AiProvider]) {
  return status === 'saved' || status === 'environment';
}

type FeedbackArea = 'configuration' | 'unlock' | 'provider' | 'maintenance' | 'cleanup';
type Feedback = { area: FeedbackArea; text: string; error: boolean };

export function AiConfiguration({
  client,
  onChange,
  children,
  advanced,
}: {
  client: AiSettingsClient;
  onChange?: (value: AiSettings['capabilities']) => void;
  children?: ReactNode;
  advanced?: ReactNode;
}) {
  const [capabilities, setCapabilities] = useState<AiSettings['capabilities']>();
  const [settings, setSettings] = useState<AiSettings>();
  const [primary, setPrimary] = useState<AiProvider>('groq');
  const [speech, setSpeech] = useState<SpeechProviderId | null>(null);
  const [model, setModel] = useState('');
  const [endpoint, setEndpoint] = useState('');
  const [key, setKey] = useState('');
  const [speechKey, setSpeechKey] = useState('');
  const [token, setToken] = useState('');
  const [tokenVisible, setTokenVisible] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const working = useRef<AbortController | null>(null);
  const providerSelect = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const unlocked = Boolean(settings);
  useEffect(() => {
    const controller = new AbortController();
    void client
      .readAiCapabilities(controller.signal)
      .then(setCapabilities)
      .catch((cause: Error) => {
        if (!controller.signal.aborted)
          setFeedback({ area: 'configuration', text: cause.message, error: true });
      });
    return () => {
      controller.abort();
      working.current?.abort();
    };
  }, [client]);
  useEffect(() => {
    if (unlocked) providerSelect.current?.focus();
  }, [unlocked]);
  useEffect(() => {
    if (busy || !returnFocus.current) return;
    const control = returnFocus.current;
    returnFocus.current = null;
    if (document.activeElement === document.body) {
      const target =
        control.isConnected && !control.matches(':disabled') ? control : providerSelect.current;
      target?.focus();
    }
  }, [busy, feedback]);

  function feedbackAt(area: FeedbackArea) {
    return feedback?.area === area ? (
      <p
        role={feedback.error ? 'alert' : 'status'}
        className={feedback.error ? 'error' : undefined}
      >
        {feedback.text}
      </p>
    ) : null;
  }

  async function run(
    area: FeedbackArea,
    operation: (signal: AbortSignal) => Promise<AiSettings>,
    success?: string,
    keepDraft = false,
  ) {
    if (working.current) return;
    const controller = new AbortController();
    working.current = controller;
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true);
    setFeedback(undefined);
    try {
      const result = await operation(controller.signal);
      if (controller.signal.aborted) return;
      if (!keepDraft) {
        setSettings(result);
        setCapabilities(result.capabilities);
        setPrimary(result.primary ?? 'groq');
        setSpeech(result.primary === 'claude' ? result.speech : null);
        setModel(result.primary ? (result.model ?? '') : '');
        setEndpoint(result.endpoint === result.custom?.endpoint ? (result.endpoint ?? '') : '');
        setKey('');
        setSpeechKey('');
      }
      if (success) setFeedback({ area, text: success, error: false });
    } catch (cause) {
      if (!controller.signal.aborted)
        setFeedback({
          area,
          text: cause instanceof Error ? cause.message : 'Unable to update AI settings.',
          error: true,
        });
    } finally {
      if (working.current === controller) working.current = null;
      setBusy(false);
    }
  }

  function change(area: FeedbackArea, command: AiSettingsCommand, success: string) {
    void run(
      area,
      async (signal) => {
        const result = await client.changeAiSettings(token, command, signal);
        if (command.action !== 'test') {
          onChange?.(result.capabilities);
        }
        return result;
      },
      success,
      command.action === 'test',
    );
  }

  const keyStatus = endpoint
    ? (settings?.custom?.credential ?? 'missing')
    : settings?.credentials[primary];
  const missingRequired = Boolean(
    (!key.trim() && (!keyStatus || !availableKey(keyStatus))) ||
    (endpoint && !model.trim()) ||
    (primary === 'claude' &&
      speech &&
      !speechKey.trim() &&
      settings &&
      !availableKey(settings.credentials[speech])),
  );

  function submit(action: 'test' | 'save') {
    if (!settings || missingRequired) return;
    const parsed = aiSettingsCommandSchema.safeParse({
      action,
      revision: settings.revision,
      primary,
      speech: primary === 'claude' ? speech : null,
      ...(model.trim() && { model: model.trim() }),
      ...(endpoint && { endpoint }),
      ...(key.trim() && { key: key.trim() }),
      ...(primary === 'claude' && speech && speechKey.trim() && { speechKey: speechKey.trim() }),
    });
    if (!parsed.success) {
      setFeedback({
        area: 'provider',
        error: true,
        text:
          model.trim() && !aiModelSchema.safeParse(model.trim()).success
            ? 'Enter a supported model ID without spaces.'
            : 'Enter valid API keys without spaces.',
      });
      return;
    }
    change(
      'provider',
      parsed.data,
      action === 'test'
        ? 'Connection test passed. Select Save Settings to apply your changes.'
        : 'Configuration verified and saved for new sessions.',
    );
  }

  function remove(provider: AiProvider) {
    if (
      settings &&
      window.confirm(
        `Remove the saved key and disable environment fallback for ${providers[provider].name}?`,
      )
    )
      change(
        'provider',
        { action: 'remove', revision: settings.revision, provider },
        'Credential removed for future sessions.',
      );
  }

  return (
    <section aria-labelledby="ai" className="ai-configuration">
      <div className="ai-config-heading">
        <div>
          <p className="ai-eyebrow">PROVIDER SETUP</p>
          <h2 id="ai">AI Configuration</h2>
          <p>Choose the AI provider, credentials and model used by new sessions.</p>
        </div>
        {capabilities && (
          <span className={`ai-state-pill ai-state-${capabilities.configuration}`}>
            {capabilities.configuration === 'configured'
              ? 'Provider configured'
              : capabilities.configuration === 'missing'
                ? 'Setup required'
                : capabilities.configuration === 'disabled'
                  ? 'AI disabled'
                  : 'Configuration unavailable'}
          </span>
        )}
      </div>

      {capabilities && (
        <div className="ai-capability-panel">
          <div className="ai-panel-heading">
            <div>
              <h3>Runtime capabilities</h3>
              <p>Availability is controlled by the backend policy.</p>
            </div>
            <span>
              {[
                capabilities.language,
                capabilities.captions,
                capabilities.audio,
                capabilities.vision,
              ].filter(Boolean).length}{' '}
              / 4 available
            </span>
          </div>
          <ul className="ai-capability-list">
            {[
              ['AI answers', capabilities.language],
              ['Captions', capabilities.captions],
              ['Tab audio', capabilities.audio],
              ['Vision', capabilities.vision],
            ].map(([label, available]) => (
              <li key={label as string} data-available={String(available)}>
                <span className="ai-capability-dot" aria-hidden="true" />
                <span>{label}</span>
                <strong>{available ? 'Available' : 'Off'}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      {!capabilities && feedback?.area !== 'configuration' && (
        <p className="ai-loading" role="status">Checking backend configuration…</p>
      )}
      {feedbackAt('configuration')}

      {capabilities?.configuration === 'unavailable' && (
        <p className="ai-inline-error" role="alert">
          The backend credential store could not be read. Check the server's secret-store path,
          encryption key and file permissions before changing providers.
        </p>
      )}
      {capabilities?.configuration === 'disabled' && (
        <p className="ai-inline-notice" role="status">
          AI processing is disabled by the backend. Provider settings can be prepared, but AI
          features remain unavailable until the server operator enables the required AI policy.
        </p>
      )}

      {capabilities && !capabilities.settingsEnabled && (
        <div className="ai-setup-required">
          <div className="ai-setup-heading">
            <span className="ai-setup-kicker">SERVER SETUP REQUIRED</span>
            <h3>Enable provider controls in this page</h3>
          </div>
          <p>
            Provider editing is not enabled on this backend. Its provider is controlled by server
            environment settings (or has not been configured yet). To choose Groq, OpenAI, Gemini or
            Claude and manage API keys here, the server operator must enable encrypted managed
            settings.
          </p>
          <ol>
            <li>
              Create a private, persistent directory owned by the backend user. Use it for the
              encrypted settings file and keep it outside the repository.
            </li>
            <li>
              Configure <code>AI_SETTINGS_PATH</code>, <code>AI_SETTINGS_KEY</code> and{' '}
              <code>AI_ADMIN_TOKEN</code> on the backend. The encryption key and admin token must
              be different secrets.
            </li>
            <li>
              Allow this extension's exact <code>chrome-extension://</code> origin in{' '}
              <code>WS_ALLOWED_ORIGINS</code>, then restart the backend.
            </li>
          </ol>
          <div className="ai-setup-command">
            <span>Generate each secret independently (run twice):</span>
            <code>node -p "require('node:crypto').randomBytes(32).toString('base64url')"</code>
          </div>
          <p className="ai-setup-footnote">
            For Docker Compose, mount the private directory as a persistent volume and point
            <code> AI_SETTINGS_PATH </code> to the file inside that mount. Never put provider keys,
            the encryption key or the admin token in the extension build or source control.
          </p>
          <a
            href="https://github.com/jisan-sarkar/shadow-mind/blob/dev/docs/integration.md#manage-ai-providers-from-the-extension"
            target="_blank"
            rel="noreferrer"
          >
            Read the backend setup guide
          </a>
        </div>
      )}

      {capabilities?.settingsEnabled && !settings && (
        <form
          className="ai-admin-form"
          aria-label="Admin access required"
          onSubmit={(event) => {
            event.preventDefault();
            void run('unlock', (signal) => client.readAiSettings(token.trim(), signal));
          }}
        >
          <div>
            <p className="ai-eyebrow">SECURE ACCESS</p>
            <h3>Unlock provider settings</h3>
            <p>The backend admin token authorizes changes to this server's shared AI configuration.</p>
          </div>
          <label htmlFor="admin-token">Backend admin token</label>
          <div className="key-field">
            <input
              id="admin-token"
              type={tokenVisible ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.currentTarget.value.trim())}
              disabled={busy}
              maxLength={128}
              aria-describedby="admin-token-help"
              placeholder="Paste the admin token from your server configuration"
            />
            <button
              type="button"
              disabled={busy || !token}
              aria-pressed={tokenVisible}
              onClick={() => setTokenVisible((visible) => !visible)}
            >
              {tokenVisible ? 'Hide' : 'Show'}
            </button>
          </div>
          <p id="admin-token-help" className="ai-field-hint">
            Used only in this Settings page session. It is not saved in extension storage.
          </p>
          <button className="primary" disabled={busy || token.length < 43}>
            {busy ? 'Verifying access…' : 'Unlock settings'}
          </button>
          {feedbackAt('unlock')}
        </form>
      )}

      {settings && (
        <>
          <div className="ai-current-config">
            <div>
              <span className="ai-current-label">CURRENT PROVIDER</span>
              <strong>
                {settings.primary
                  ? providers[settings.primary].name
                  : settings.capabilities.language
                    ? 'Backend environment'
                    : 'Not configured'}
              </strong>
            </div>
            <p>Provider changes are verified before saving and apply to new sessions.</p>
          </div>

          <form
            className="ai-provider-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit('save');
            }}
          >
            <fieldset disabled={busy}>
              <div className="ai-form-section">
                <div className="ai-form-step">
                  <span>01</span>
                  <div>
                    <h3>Choose your AI provider</h3>
                    <p>Select the service that will generate AI answers.</p>
                  </div>
                </div>
                <div className="ai-provider-grid" role="group" aria-label="AI provider">
                  {aiProviders.map((provider) => (
                    <button
                      key={provider}
                      ref={provider === primary ? providerSelect : undefined}
                      type="button"
                      className="ai-provider-card"
                      aria-pressed={primary === provider}
                      onClick={() => {
                        if (provider === primary) return;
                        setPrimary(provider);
                        setModel(provider === settings.primary ? (settings.model ?? '') : '');
                        setEndpoint(
                          provider === settings.primary &&
                            settings.endpoint === settings.custom?.endpoint
                            ? (settings.endpoint ?? '')
                            : '',
                        );
                        setFeedback(undefined);
                        setSpeech(settings.primary === 'claude' ? settings.speech : null);
                        setKey('');
                        setSpeechKey('');
                      }}
                    >
                      <span className="ai-provider-logo" aria-hidden="true">
                        {provider === 'groq' ? (
                          <span>G</span>
                        ) : (
                          <img src={`/providers/${provider}.svg`} width="26" height="26" alt="" />
                        )}
                      </span>
                      <span className="ai-provider-card-copy">
                        <strong>{providers[provider].name}</strong>
                        <small>{providers[provider].description}</small>
                      </span>
                      {primary === provider && <span className="ai-provider-selected">Selected</span>}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ai-form-section">
                <div className="ai-form-step">
                  <span>02</span>
                  <div>
                    <h3>Credentials and model</h3>
                    <p>Enter the API key for this provider and choose a model ID.</p>
                  </div>
                </div>

                {primary === 'openai' && settings.custom && (
                  <div className="field">
                    <label htmlFor="endpoint">API endpoint</label>
                    <select
                      id="endpoint"
                      value={endpoint}
                      onChange={(event) => {
                        const next = event.currentTarget.value;
                        setEndpoint(next);
                        setModel(next === (settings.endpoint ?? '') ? (settings.model ?? '') : '');
                        setKey('');
                        setFeedback(undefined);
                      }}
                    >
                      <option value="">OpenAI default</option>
                      <option value={settings.custom.endpoint}>Approved custom endpoint</option>
                    </select>
                    {endpoint && (
                      <p className="ai-field-hint">
                        {endpoint} · Language and vision only
                      </p>
                    )}
                  </div>
                )}

                <div className="ai-field-grid">
                  <div className="field">
                    <label htmlFor="model">Model ID</label>
                    <input
                      id="model"
                      value={model}
                      placeholder={endpoint ? 'Enter a model ID' : 'Use provider default'}
                      onChange={(event) => {
                        setModel(event.currentTarget.value);
                        setFeedback(undefined);
                      }}
                      maxLength={128}
                      required={Boolean(endpoint)}
                      autoComplete="off"
                      spellCheck={false}
                      aria-describedby="model-help"
                    />
                    <p id="model-help" className="ai-field-hint">
                      Leave blank to use the backend's default model, or enter the exact model ID
                      supported by your provider.
                    </p>
                  </div>
                  <ProviderKey
                    key={`${primary}-${endpoint}-${settings.revision}`}
                    provider={primary}
                    status={keyStatus ?? 'missing'}
                    custom={Boolean(endpoint)}
                    value={key}
                    onChange={(value) => {
                      setKey(value);
                      setFeedback(undefined);
                    }}
                    disabled={busy}
                  />
                </div>

                {keyStatus && availableKey(keyStatus) && (
                  <button
                    type="button"
                    className="ai-remove-key"
                    onClick={() => {
                      if (!endpoint) remove(primary);
                      else if (
                        window.confirm('Remove the saved key for the approved custom endpoint?')
                      )
                        change(
                          'provider',
                          { action: 'remove-custom', revision: settings.revision },
                          'Credential removed for future sessions.',
                        );
                    }}
                  >
                    Remove {endpoint ? 'custom endpoint' : providers[primary].name} key
                  </button>
                )}
              </div>

              {primary === 'claude' && (
                <div className="ai-form-section">
                  <div className="ai-form-step">
                    <span>03</span>
                    <div>
                      <h3>Speech recognition</h3>
                      <p>Optional. Choose a separate provider for tab-audio transcription.</p>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="speech-provider">Speech recognition provider</label>
                    <select
                      id="speech-provider"
                      value={speech ?? ''}
                      onChange={(event) => {
                        setSpeech((event.currentTarget.value || null) as SpeechProviderId | null);
                        setSpeechKey('');
                        setFeedback(undefined);
                      }}
                    >
                      <option value="">No tab-audio transcription</option>
                      {(['groq', 'openai', 'gemini'] as const).map((name) => (
                        <option key={name} value={name}>
                          {providers[name].name}
                        </option>
                      ))}
                    </select>
                    {!speech && (
                      <p className="ai-field-hint">
                        Claude can still answer from captions and shared images when those
                        capabilities are enabled.
                      </p>
                    )}
                    {speech && (
                      <>
                        <ProviderKey
                          key={`${speech}-${settings.revision}`}
                          provider={speech}
                          status={settings.credentials[speech]}
                          value={speechKey}
                          onChange={(value) => {
                            setSpeechKey(value);
                            setFeedback(undefined);
                          }}
                          disabled={busy}
                        />
                        {availableKey(settings.credentials[speech]) && (
                          <button
                            type="button"
                            className="ai-remove-key"
                            onClick={() => remove(speech)}
                          >
                            Remove {providers[speech].name} key
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}

              <div className="ai-form-actions">
                <p>Test first to verify the credentials and selected model.</p>
                <div className="actions">
                  <button
                    type="button"
                    disabled={missingRequired}
                    onClick={() => submit('test')}
                  >
                    Test connection
                  </button>
                  <button className="primary" disabled={missingRequired}>
                    Save configuration
                  </button>
                </div>
              </div>
              {busy && <p role="status">Verifying and saving…</p>}
            </fieldset>
            {feedbackAt('provider')}
          </form>
        </>
      )}

      {settings && (
        <details className="ai-advanced-settings">
          <summary>Advanced provider settings</summary>
          <div className="actions">
            <button
              disabled={busy}
              onClick={() =>
                void run('maintenance', (signal) => client.readAiSettings(token, signal))
              }
            >
              Reload saved settings
            </button>
            <button
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Clear all saved provider overrides and restore environment defaults?',
                  )
                )
                  change(
                    'maintenance',
                    { action: 'reset', revision: settings.revision },
                    'Environment defaults restored for new sessions.',
                  );
              }}
            >
              Reset to environment defaults
            </button>
          </div>
          {feedbackAt('maintenance')}
          <div className="cleanup">
            <button
              disabled={busy}
              onClick={() => {
                if (
                  window.confirm(
                    'Remove all saved AI credentials on this backend before uninstalling? All sessions must be closed.',
                  )
                )
                  change(
                    'cleanup',
                    { action: 'purge', revision: settings.revision },
                    'All saved AI credentials removed. You can now uninstall the extension.',
                  );
              }}
            >
              Remove all saved AI credentials before uninstall
            </button>
            {feedbackAt('cleanup')}
          </div>
          {advanced}
        </details>
      )}
      {children}
    </section>
  );
}
