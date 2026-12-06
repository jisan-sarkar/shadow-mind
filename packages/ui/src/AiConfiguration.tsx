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
    description: 'Fast open-model inference',
  },
  openai: {
    name: 'OpenAI',
    keys: 'https://platform.openai.com/api-keys',
    description: 'GPT models for general use',
  },
  gemini: {
    name: 'Google Gemini',
    keys: 'https://aistudio.google.com/app/apikey',
    description: "Google's multimodal models",
  },
  claude: {
    name: 'Anthropic Claude',
    keys: 'https://platform.claude.com/settings/keys',
    description: 'Advanced reasoning models',
  },
};
const credentialLabels = {
  saved: 'Key saved securely on the backend',
  environment: 'Using backend environment key',
  removed: 'Saved key removed; environment fallback disabled',
  missing: 'No key configured',
};

function ProviderKey({
  provider,
  status,
  value,
  onChange,
  disabled,
  custom,
  showLink = true,
  extensionLayout = false,
}: {
  provider: AiProvider;
  status: AiSettings['credentials'][AiProvider];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  custom?: boolean;
  showLink?: boolean;
  extensionLayout?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { name, keys } = providers[provider];
  const label = custom ? 'Custom endpoint' : name;
  useEffect(() => {
    if (!value || disabled) setVisible(false);
  }, [value, disabled]);
  return (
    <div className="field ai-provider-key">
      <label htmlFor={'key-' + provider}>{label} API key</label>
      <div className="key-field ai-key-field">
        <input
          id={'key-' + provider}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          maxLength={4096}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          aria-describedby={'status-' + provider}
          placeholder={availableKey(status) ? 'Enter a replacement key' : 'Enter API key'}
        />
        <button
          type="button"
          className="ai-key-visibility"
          disabled={!value || disabled}
          aria-pressed={visible}
          aria-label={(visible ? 'Hide ' : 'Show ') + label + ' API key'}
          onClick={() => setVisible((current) => !current)}
        >
          {extensionLayout ? (
            visible ? (
              'Hide'
            ) : (
              'Show'
            )
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {visible ? (
                <>
                  <path d="M3 3l18 18" />
                  <path d="M10.6 10.6a2 2 0 002.8 2.8" />
                  <path d="M9.9 5.2A10.8 10.8 0 0112 5c5.5 0 9 7 9 7a14.8 14.8 0 01-3.1 3.8" />
                  <path d="M6.2 6.2C3.9 7.7 2 12 2 12s3.5 7 10 7a10.5 10.5 0 004.1-.8" />
                </>
              ) : (
                <>
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </>
              )}
            </svg>
          )}
        </button>
      </div>
      <div className="key-meta ai-key-meta">
        <span id={'status-' + provider} data-credential={status}>
          {extensionLayout && <span aria-hidden="true">{availableKey(status) ? '✓' : 'ⓘ'} </span>}
          {credentialLabels[status]}
        </span>
        {showLink && (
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
  extensionLayout = false,
  troubleshooting,
}: {
  client: AiSettingsClient;
  onChange?: (value: AiSettings['capabilities']) => void;
  children?: ReactNode;
  advanced?: ReactNode;
  extensionLayout?: boolean;
  troubleshooting?: ReactNode;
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
  const [operationLabel, setOperationLabel] = useState('');
  const [readAttempt, setReadAttempt] = useState(0);
  const [recoverySettings, setRecoverySettings] = useState(false);
  const working = useRef<AbortController | null>(null);
  const providerGroupRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const unlocked = Boolean(settings);
  useEffect(() => {
    const controller = new AbortController();
    void client
      .readAiCapabilities(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCapabilities(value);
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted)
          setFeedback({ area: 'configuration', text: cause.message, error: true });
      });
    return () => {
      controller.abort();
      working.current?.abort();
    };
  }, [client, readAttempt]);
  useEffect(() => {
    if (unlocked) providerGroupRef.current?.focus();
  }, [unlocked]);
  useEffect(() => {
    if (busy || !returnFocus.current) return;
    const control = returnFocus.current;
    returnFocus.current = null;
    if (document.activeElement === document.body) {
      const target =
        control.isConnected && !control.matches(':disabled') ? control : providerGroupRef.current;
      target?.focus();
    }
  }, [busy, feedback]);

  function feedbackAt(area: FeedbackArea) {
    if (extensionLayout && feedback?.area === area) {
      return (
        <div
          className={'b07-feedback' + (feedback.error ? ' bad' : '')}
          role={feedback.error ? 'alert' : 'status'}
        >
          <strong>
            {feedback.error
              ? 'Request failed'
              : area === 'cleanup'
                ? 'Credentials removed'
                : area === 'maintenance'
                  ? 'Configuration updated'
                  : feedback.text.startsWith('Connection test passed.')
                    ? 'Connection verified'
                    : feedback.text.startsWith('Configuration verified and saved')
                      ? 'Configuration saved'
                      : feedback.text.startsWith('Credential removed')
                        ? 'Credential removed'
                        : 'Configuration feedback'}
          </strong>
          <p>{feedback.text}</p>
        </div>
      );
    }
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
    label = 'Updating configuration…',
  ) {
    if (working.current) return;
    const controller = new AbortController();
    working.current = controller;
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBusy(true);
    setOperationLabel(label);
    setTokenVisible(false);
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
      setOperationLabel('');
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
      command.action === 'test'
        ? 'Testing connection…'
        : command.action === 'save'
          ? 'Verifying and saving…'
          : 'Updating configuration…',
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
  const savedSpeech = settings?.primary === 'claude' ? settings.speech : null;
  const savedEndpoint =
    settings && settings.endpoint === settings.custom?.endpoint ? (settings.endpoint ?? '') : '';
  const draftDirty = Boolean(
    settings &&
    (primary !== (settings.primary ?? 'groq') ||
      speech !== savedSpeech ||
      model !== (settings.primary ? (settings.model ?? '') : '') ||
      endpoint !== savedEndpoint ||
      key.trim() ||
      speechKey.trim()),
  );

  const validation = !settings
    ? ''
    : !key.trim() && (!keyStatus || !availableKey(keyStatus))
      ? 'Enter the API key for the selected provider.'
      : /[^\x21-\x7e]/.test(key.trim()) ||
          (primary === 'claude' && speech && /[^\x21-\x7e]/.test(speechKey.trim()))
        ? 'API keys must contain printable characters without spaces.'
        : model.trim() && !aiModelSchema.safeParse(model.trim()).success
          ? 'Enter a supported model ID without spaces.'
          : endpoint && !model.trim()
            ? 'A custom endpoint requires an explicit model ID.'
            : primary === 'claude' &&
                speech &&
                !speechKey.trim() &&
                !availableKey(settings.credentials[speech])
              ? 'Enter the API key for the selected speech provider.'
              : '';
  const configurationBlocked =
    extensionLayout &&
    (!capabilities?.settingsEnabled ||
      (!recoverySettings &&
        (capabilities.configuration === 'disabled' ||
          capabilities.configuration === 'unavailable')));
  const canSubmit = !missingRequired && (!extensionLayout || !validation) && !configurationBlocked;
  function resetDraft() {
    if (!settings) return;
    setPrimary(settings.primary ?? 'groq');
    setSpeech(settings.primary === 'claude' ? settings.speech : null);
    setModel(settings.primary ? (settings.model ?? '') : '');
    setEndpoint(savedEndpoint);
    setKey('');
    setSpeechKey('');
    setFeedback(undefined);
  }

  function submit(action: 'test' | 'save') {
    if (!settings || !canSubmit || working.current) return;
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
        ? 'Connection test passed. Save to apply this configuration.'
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

  const statusLabel =
    extensionLayout && capabilities?.configuration === 'disabled'
      ? 'AI disabled'
      : extensionLayout && capabilities?.configuration === 'unavailable'
        ? 'Unavailable'
        : extensionLayout && capabilities?.settingsEnabled && !settings
          ? 'Admin access required'
          : !extensionLayout && settings && draftDirty
            ? 'Unsaved changes'
            : !capabilities
              ? 'Checking…'
              : !capabilities.settingsEnabled
                ? 'Server-managed'
                : capabilities.configuration === 'configured'
                  ? 'Configured'
                  : capabilities.configuration === 'missing'
                    ? 'Needs setup'
                    : capabilities.configuration === 'disabled'
                      ? 'AI disabled'
                      : 'Unavailable';

  return (
    <section aria-labelledby="ai" className="ai-configuration">
      <div className="ai-config-heading">
        <div>
          <h2 id="ai">AI Configuration</h2>
          <p>
            {extensionLayout
              ? 'Manage your AI provider and model.'
              : 'Choose a provider, add credentials, and select a model.'}
          </p>
        </div>
        <span
          className={
            'ai-state-pill ai-state-' +
            (!extensionLayout && settings && draftDirty
              ? 'draft'
              : extensionLayout && capabilities?.settingsEnabled && !settings
                ? 'locked'
                : (capabilities?.configuration ?? 'checking'))
          }
          role="status"
          aria-live="polite"
        >
          {!extensionLayout && <span className="ai-state-indicator" aria-hidden="true" />}
          {statusLabel}
        </span>
      </div>

      {!capabilities &&
        feedback?.area !== 'configuration' &&
        (extensionLayout ? (
          <div className="b07-unavailable" role="status">
            <span className="b07-state-icon" aria-hidden="true">
              ↻
            </span>
            <h3>Checking configuration…</h3>
            <p>Retrieving provider status from the backend.</p>
          </div>
        ) : (
          <p className="ai-loading" role="status">
            Checking backend configuration…
          </p>
        ))}
      {feedbackAt('configuration')}
      {extensionLayout && feedback?.area === 'configuration' && feedback.error && (
        <button
          className="quiet b07-retry"
          type="button"
          onClick={() => {
            setFeedback(undefined);
            setCapabilities(undefined);
            setReadAttempt((n) => n + 1);
          }}
        >
          Retry configuration check
        </button>
      )}

      {!extensionLayout && capabilities?.configuration === 'unavailable' && (
        <p className="ai-inline-error" role="alert">
          The backend credential store could not be read. Check the server's secret-store path,
          encryption key and file permissions before changing providers.
        </p>
      )}
      {!extensionLayout && capabilities?.configuration === 'disabled' && (
        <p className="ai-inline-notice" role="status">
          AI processing is disabled by the backend. Provider settings will remain unavailable until
          the server operator enables the required AI policy.
        </p>
      )}

      {extensionLayout &&
        (capabilities?.configuration === 'unavailable' ||
          capabilities?.configuration === 'disabled') && (
          <div className="b07-unavailable" role="status">
            <span className="b07-state-icon" aria-hidden="true">
              ⓘ
            </span>
            <h3>
              {capabilities.configuration === 'disabled'
                ? 'AI processing is disabled'
                : 'Configuration unavailable'}
            </h3>
            <p>
              {capabilities.configuration === 'disabled'
                ? 'Your backend administrator must enable AI processing.'
                : 'The backend credential store could not be read. Check the secret-store path, encryption key and file permissions.'}
            </p>
            {troubleshooting}
            {capabilities.settingsEnabled && !recoverySettings && (
              <button type="button" className="quiet" onClick={() => setRecoverySettings(true)}>
                Manage credentials with admin access
              </button>
            )}
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => {
                setFeedback(undefined);
                setCapabilities(undefined);
                setSettings(undefined);
                setRecoverySettings(false);
                setToken('');
                setKey('');
                setSpeechKey('');
                setReadAttempt((n) => n + 1);
              }}
            >
              Retry configuration check
            </button>
          </div>
        )}
      {capabilities &&
        !capabilities.settingsEnabled &&
        (!extensionLayout ||
          (capabilities.configuration !== 'disabled' &&
            capabilities.configuration !== 'unavailable')) && (
          <div className="ai-setup-required">
            <div className="ai-setup-heading">
              {!extensionLayout && <span className="ai-setup-kicker">SERVER SETUP REQUIRED</span>}
              <h3>
                {extensionLayout ? 'Managed by your server' : 'Enable secure provider management'}
              </h3>
              <p>
                Provider editing is disabled on this backend. Enable encrypted managed settings to
                choose a provider and manage API keys here.
              </p>
            </div>
            {extensionLayout ? (
              <details className="ai-advanced-settings">
                <summary>Backend setup requirements</summary>
                <div className="ai-advanced-content">
                  <code>AI_SETTINGS_PATH</code>
                  <code>AI_SETTINGS_KEY</code>
                  <code>AI_ADMIN_TOKEN</code>
                  <p className="ai-field-hint">
                    Keep the encrypted settings file in persistent private storage. Add this
                    extension's exact origin to <code>WS_ALLOWED_ORIGINS</code>, then restart the
                    backend.
                  </p>
                </div>
              </details>
            ) : (
              <>
                <div className="ai-setup-requirements">
                  <span>Backend configuration required</span>
                  <div>
                    <code>AI_SETTINGS_PATH</code>
                    <code>AI_SETTINGS_KEY</code>
                    <code>AI_ADMIN_TOKEN</code>
                  </div>
                </div>
                <p className="ai-field-hint">
                  Keep the encrypted settings file in persistent private storage. Add this
                  extension's exact origin to <code>WS_ALLOWED_ORIGINS</code>, then restart the
                  backend.
                </p>
              </>
            )}
            <a
              href="https://github.com/jisan-sarkar/shadow-mind/blob/dev/docs/integration.md#manage-ai-providers-from-the-extension"
              target="_blank"
              rel="noreferrer"
            >
              Read the backend setup guide
              <span aria-hidden="true"> ↗</span>
            </a>
          </div>
        )}

      {capabilities?.settingsEnabled && !settings && !configurationBlocked && (
        <form
          className="ai-admin-form"
          aria-label="Admin access required"
          onSubmit={(event) => {
            event.preventDefault();
            void run('unlock', (signal) => client.readAiSettings(token.trim(), signal));
          }}
        >
          <div className="ai-admin-heading">
            {!extensionLayout && <span className="ai-setup-kicker">SECURE ACCESS</span>}
            <h3>Unlock provider settings</h3>
            <p>
              The backend admin token authorizes changes to this server's shared AI configuration.
            </p>
          </div>
          <div className="field">
            <label htmlFor="admin-token">Backend admin token</label>
            <div className="key-field ai-key-field">
              <input
                id="admin-token"
                type={tokenVisible ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(event) => {
                  const value = event.currentTarget.value.trim();
                  setToken(value);
                  if (!value) setTokenVisible(false);
                }}
                disabled={busy}
                maxLength={128}
                aria-describedby="admin-token-help"
                placeholder="Paste the admin token from your server configuration"
              />
              <button
                type="button"
                className="ai-admin-key-toggle"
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
          </div>
          <button className="primary" disabled={busy || token.length < 43}>
            {busy ? 'Verifying access…' : 'Unlock settings'}
          </button>
          {feedbackAt('unlock')}
          {extensionLayout && advanced}
        </form>
      )}

      {settings && !configurationBlocked && (
        <form
          className="ai-provider-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit('save');
          }}
        >
          <fieldset disabled={busy}>
            <div className="ai-provider-section">
              <div className="ai-section-heading">
                <h3 id="ai-provider-selection">
                  {extensionLayout ? 'AI provider' : 'Select AI provider'}
                </h3>
                {!extensionLayout && <p>This provider powers AI answers and analysis.</p>}
              </div>
              <div
                ref={providerGroupRef}
                className="ai-provider-grid"
                role="group"
                aria-label="AI provider"
                tabIndex={-1}
              >
                {aiProviders.map((provider) => (
                  <button
                    key={provider}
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
                      setSpeech(
                        provider === 'claude' && settings.primary === 'claude'
                          ? settings.speech
                          : null,
                      );
                      setKey('');
                      setSpeechKey('');
                    }}
                  >
                    <span className="ai-provider-logo" aria-hidden="true">
                      {provider === 'groq' ? (
                        <span>G</span>
                      ) : (
                        <img
                          src={'/providers/' + provider + '.svg'}
                          width="26"
                          height="26"
                          alt=""
                        />
                      )}
                    </span>
                    <span className="ai-provider-card-copy">
                      <strong>{providers[provider].name}</strong>
                      <small
                        data-active={
                          extensionLayout &&
                          provider === settings.primary &&
                          capabilities?.configuration === 'configured'
                        }
                      >
                        {extensionLayout
                          ? provider === settings.primary &&
                            capabilities?.configuration === 'configured'
                            ? 'Active provider'
                            : primary === provider
                              ? 'Selected'
                              : 'Available to configure'
                          : providers[provider].description}
                      </small>
                    </span>
                    <span className="ai-provider-indicator" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>

            <div className="ai-config-grid">
              <div className="ai-config-card">
                <div className="ai-config-card-heading">
                  <div>
                    <h3 id="ai-provider-config-title">{providers[primary].name} configuration</h3>
                    <p>
                      {extensionLayout
                        ? draftDirty
                          ? 'Unsaved changes'
                          : 'Applies to new sessions'
                        : 'Configure your credentials and model.'}
                    </p>
                  </div>
                  <a
                    className="ai-provider-key-link"
                    href={providers[primary].keys}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Get an API key <span aria-hidden="true">↗</span>
                  </a>
                </div>

                <ProviderKey
                  key={primary + '-' + endpoint + '-' + settings.revision}
                  provider={primary}
                  status={keyStatus ?? 'missing'}
                  custom={Boolean(endpoint)}
                  value={key}
                  onChange={(value) => {
                    setKey(value);
                    setFeedback(undefined);
                  }}
                  disabled={busy}
                  showLink={false}
                  extensionLayout={extensionLayout}
                />

                <div className="field">
                  <label htmlFor="model">Model ID</label>
                  <input
                    id="model"
                    aria-label="AI model ID"
                    value={model}
                    placeholder="Use provider default"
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
                    {endpoint
                      ? 'An approved custom endpoint requires an explicit model ID.'
                      : "Leave blank to use the provider's default model."}
                  </p>
                </div>

                {primary === 'openai' && (
                  <div className="field">
                    <label htmlFor="endpoint">Base URL (optional)</label>
                    {settings.custom ? (
                      <select
                        id="endpoint"
                        value={endpoint}
                        onChange={(event) => {
                          const next = event.currentTarget.value;
                          setEndpoint(next);
                          setModel(
                            next === (settings.endpoint ?? '') ? (settings.model ?? '') : '',
                          );
                          setKey('');
                          setFeedback(undefined);
                        }}
                      >
                        <option value="">https://api.openai.com/v1</option>
                        <option value={settings.custom.endpoint}>{settings.custom.endpoint}</option>
                      </select>
                    ) : (
                      <input
                        id="endpoint"
                        value="https://api.openai.com/v1"
                        readOnly
                        aria-readonly="true"
                      />
                    )}
                    <p className="ai-field-hint">
                      Custom endpoints must be approved by the backend operator.
                    </p>
                  </div>
                )}

                {!extensionLayout && keyStatus && availableKey(keyStatus) && (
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

                {(!extensionLayout || primary === 'claude') && (
                  <details className="ai-advanced-settings">
                    <summary>
                      <span>Advanced options</span>
                      {!extensionLayout && <small>Optional</small>}
                    </summary>
                    <div className="ai-advanced-content">
                      {primary === 'claude' && (
                        <div className="ai-advanced-section">
                          <div>
                            <h4>Speech recognition</h4>
                            <p>Use a separate provider for tab-audio transcription.</p>
                          </div>
                          <div className="field">
                            <label htmlFor="speech-provider">Speech recognition provider</label>
                            <select
                              id="speech-provider"
                              value={speech ?? ''}
                              onChange={(event) => {
                                setSpeech(
                                  (event.currentTarget.value || null) as SpeechProviderId | null,
                                );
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
                                Claude can still answer from captions and shared images when
                                enabled.
                              </p>
                            )}
                            {speech && (
                              <ProviderKey
                                key={speech + '-' + settings.revision}
                                provider={speech}
                                status={settings.credentials[speech]}
                                value={speechKey}
                                onChange={(value) => {
                                  setSpeechKey(value);
                                  setFeedback(undefined);
                                }}
                                disabled={busy}
                                extensionLayout={extensionLayout}
                              />
                            )}
                            {!extensionLayout &&
                              speech &&
                              availableKey(settings.credentials[speech]) && (
                                <button
                                  type="button"
                                  className="ai-remove-key"
                                  onClick={() => remove(speech)}
                                >
                                  Remove {providers[speech].name} key
                                </button>
                              )}
                          </div>
                        </div>
                      )}

                      {!extensionLayout && (
                        <div className="ai-advanced-section">
                          <div>
                            <h4>Configuration management</h4>
                            <p>Reload saved settings or manage backend credentials.</p>
                          </div>
                          <div className="ai-maintenance-actions">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void run('maintenance', (signal) =>
                                  client.readAiSettings(token, signal),
                                )
                              }
                            >
                              Reload saved settings
                            </button>
                            <button
                              type="button"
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
                            <button
                              type="button"
                              className="ai-destructive-action"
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
                              Remove all saved credentials
                            </button>
                          </div>
                          {feedbackAt('maintenance')}
                          {feedbackAt('cleanup')}
                        </div>
                      )}
                      {!extensionLayout && advanced}
                      {!extensionLayout && children}
                    </div>
                  </details>
                )}
              </div>

              <aside className="ai-capability-card" aria-labelledby="ai-capabilities-title">
                <div className="ai-capability-heading">
                  <h3 id="ai-capabilities-title">Available capabilities</h3>
                  <p>
                    {extensionLayout
                      ? 'Based on saved provider configuration.'
                      : 'Enabled by your backend configuration.'}
                  </p>
                </div>
                <ul className="ai-capability-list">
                  {[
                    ['AI answers', capabilities?.language],
                    ['Captions', capabilities?.captions],
                    ['Tab audio', capabilities?.audio],
                    ['Vision', capabilities?.vision],
                  ].map(([label, available]) => (
                    <li key={label as string} data-available={String(Boolean(available))}>
                      <span className="ai-capability-indicator" aria-hidden="true">
                        {available ? '✓' : '–'}
                      </span>
                      <span>{label}</span>
                      <strong>
                        {available
                          ? 'Available'
                          : extensionLayout
                            ? capabilities?.configuration === 'configured'
                              ? 'Unavailable'
                              : 'Not verified'
                            : 'Off'}
                      </strong>
                    </li>
                  ))}
                </ul>
                <p className="ai-capability-note">
                  {extensionLayout
                    ? 'Testing a draft does not change saved capabilities. Availability is reported by the backend.'
                    : 'Feature availability is controlled by the backend and may vary by deployment.'}
                </p>
              </aside>
            </div>

            {extensionLayout && validation && (
              <p className="b07-validation" role="status">
                {validation}
              </p>
            )}
            {extensionLayout && feedbackAt('provider')}
            <div className="ai-action-footer">
              <div className="ai-action-secondary">
                <button
                  type="button"
                  className="ai-test-button"
                  disabled={!canSubmit}
                  onClick={() => submit('test')}
                >
                  {extensionLayout ? 'Test connection' : 'Test Connection'}
                </button>
                <button
                  type="button"
                  className="ai-reset-button"
                  disabled={busy || !draftDirty}
                  title="Discard unsaved changes"
                  onClick={resetDraft}
                >
                  Reset
                </button>
              </div>
              <button className="primary ai-save-button" type="submit" disabled={!canSubmit}>
                {extensionLayout ? 'Save configuration' : 'Save Configuration'}
              </button>
            </div>
            {busy && (
              <p className="ai-saving-status" role="status">
                {extensionLayout ? operationLabel : 'Verifying configuration…'}
              </p>
            )}
            {!extensionLayout && feedbackAt('provider')}
            {extensionLayout && (
              <>
                <details className="b07-maintenance ai-advanced-settings">
                  <summary>
                    <span aria-hidden="true">⚙</span>
                    <span>Configuration management</span>
                  </summary>
                  <div className="ai-advanced-content">
                    <p className="ai-field-hint">Maintenance and credential cleanup</p>
                    <div className="b07-maint-row">
                      <div>
                        <strong>Reload saved settings</strong>
                        <small>Retrieve the saved configuration.</small>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            draftDirty &&
                            !window.confirm(
                              'Reload saved settings? Unapplied changes will be discarded.',
                            )
                          )
                            return;
                          void run(
                            'maintenance',
                            (signal) => client.readAiSettings(token, signal),
                            'Saved settings reloaded.',
                            false,
                            'Reloading saved settings…',
                          );
                        }}
                      >
                        Reload
                      </button>
                    </div>
                    <div className="b07-maint-row">
                      <div>
                        <strong>Reset to environment defaults</strong>
                        <small>Clear saved provider overrides.</small>
                      </div>
                      <button
                        type="button"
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
                        Reset
                      </button>
                    </div>
                    <div className="b07-maint-divider" />
                    <strong className="b07-danger">Credential removal</strong>
                    <p className="ai-field-hint">
                      End active sessions before changing saved credentials. The backend enforces
                      this restriction.
                    </p>
                    {keyStatus && availableKey(keyStatus) && (
                      <div className="b07-maint-row">
                        <div>
                          <strong>
                            Remove {endpoint ? 'custom endpoint' : providers[primary].name} key
                          </strong>
                          <small>Disable environment fallback for this credential.</small>
                        </div>
                        <button
                          type="button"
                          className="ai-destructive-action"
                          aria-label={
                            'Remove ' +
                            (endpoint ? 'custom endpoint' : providers[primary].name) +
                            ' key'
                          }
                          onClick={() => {
                            if (!endpoint) remove(primary);
                            else if (
                              window.confirm(
                                'Remove the saved key for the approved custom endpoint?',
                              )
                            )
                              change(
                                'provider',
                                { action: 'remove-custom', revision: settings.revision },
                                'Credential removed for future sessions.',
                              );
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                    {primary === 'claude' &&
                      speech &&
                      availableKey(settings.credentials[speech]) && (
                        <div className="b07-maint-row">
                          <div>
                            <strong>Remove {providers[speech].name} speech key</strong>
                            <small>Affects all uses of that provider credential.</small>
                          </div>
                          <button
                            type="button"
                            className="ai-destructive-action"
                            aria-label={'Remove ' + providers[speech].name + ' speech key'}
                            onClick={() => remove(speech)}
                          >
                            Remove
                          </button>
                        </div>
                      )}
                    <div className="b07-maint-row">
                      <div>
                        <strong>Remove all saved credentials</strong>
                        <small>Backend-wide cleanup before uninstalling.</small>
                      </div>
                      <button
                        type="button"
                        className="ai-destructive-action"
                        aria-label="Remove all saved credentials"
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
                        Remove all
                      </button>
                    </div>
                    {feedbackAt('maintenance')}
                    {feedbackAt('cleanup')}
                  </div>
                </details>
                {advanced}
                {children}
              </>
            )}
          </fieldset>
        </form>
      )}
    </section>
  );
}
