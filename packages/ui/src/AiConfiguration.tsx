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
  groq: { name: 'GroqCloud', keys: 'https://console.groq.com/keys' },
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys' },
  gemini: { name: 'Google Gemini', keys: 'https://aistudio.google.com/app/apikey' },
  claude: { name: 'Anthropic Claude', keys: 'https://platform.claude.com/settings/keys' },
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
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const working = useRef<AbortController | null>(null);
  const providerSelect = useRef<HTMLSelectElement>(null);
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
    <section aria-labelledby="ai">
      <h2 id="ai">AI Configuration</h2>
      <p>Choose your provider and model. Credentials are managed by your backend.</p>
      {capabilities && (
        <>
          {!capabilities.settingsEnabled && capabilities.configuration === 'configured' && (
            <p>Managed by your server. Ask your backend operator to change the provider.</p>
          )}
          <details>
            <summary>Available capabilities</summary>
            <ul className="capabilities">
              <li>AI answers · {capabilities.language ? 'Available' : 'Unavailable'}</li>
              <li>Captions · {capabilities.captions ? 'Available' : 'Unavailable'}</li>
              <li>Tab audio · {capabilities.audio ? 'Available' : 'Unavailable'}</li>
              <li>Vision · {capabilities.vision ? 'Available' : 'Unavailable'}</li>
            </ul>
          </details>
          {capabilities.configuration === 'unavailable' && (
            <p>
              The backend credential store is unavailable. Check its configuration and permissions.
            </p>
          )}
          {capabilities.configuration === 'disabled' && (
            <p>AI is disabled in the backend configuration.</p>
          )}
        </>
      )}
      {!capabilities && feedback?.area !== 'configuration' && (
        <p role="status">Checking the backend…</p>
      )}
      {feedbackAt('configuration')}
      {capabilities?.settingsEnabled && !settings && (
        <form
          aria-label="Admin access required"
          onSubmit={(event) => {
            event.preventDefault();
            void run('unlock', (signal) => client.readAiSettings(token.trim(), signal));
          }}
        >
          <label htmlFor="admin-token">Backend admin token</label>
          <input
            id="admin-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.currentTarget.value.trim())}
            disabled={busy}
            maxLength={128}
          />
          <p>Use the admin token issued by your backend operator.</p>
          <button className="primary" disabled={busy || token.length < 43}>
            {busy ? 'Checking access…' : 'Unlock settings'}
          </button>
          {feedbackAt('unlock')}
        </form>
      )}
      {settings && (
        <>
          <p>
            {settings.primary
              ? `${settings.source === 'saved' ? 'Saved provider' : 'Environment default'} · ${providers[settings.primary].name}`
              : settings.capabilities.language
                ? 'Using the backend environment’s provider.'
                : 'Choose a provider to get started.'}
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit('save');
            }}
          >
            <fieldset disabled={busy}>
              <label htmlFor="provider">AI provider</label>
              <div className="provider-row">
                {primary !== 'groq' && (
                  <img src={`/providers/${primary}.svg`} width="22" height="22" alt="" />
                )}
                <select
                  id="provider"
                  ref={providerSelect}
                  value={primary}
                  onChange={(event) => {
                    const provider = event.currentTarget.value as AiProvider;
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
                  {aiProviders.map((provider) => (
                    <option key={provider} value={provider}>
                      {providers[provider].name}
                    </option>
                  ))}
                </select>
              </div>
              {primary === 'openai' && settings.custom && (
                <>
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
                  {endpoint && <p>{endpoint} · Language and vision only</p>}
                </>
              )}
              <label htmlFor="model">AI model ID</label>
              <input
                id="model"
                value={model}
                placeholder={endpoint ? 'Enter a model ID' : 'Provider default'}
                onChange={(event) => {
                  setModel(event.currentTarget.value);
                  setFeedback(undefined);
                }}
                maxLength={128}
                required={Boolean(endpoint)}
                autoComplete="off"
                spellCheck={false}
              />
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
              {keyStatus && availableKey(keyStatus) && (
                <button
                  type="button"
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
              {primary === 'claude' && (
                <>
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
                    <p>
                      Claude can still answer from captions and shared images when they are enabled.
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
                        <button type="button" onClick={() => remove(speech)}>
                          Remove {providers[speech].name} key
                        </button>
                      )}
                    </>
                  )}
                </>
              )}
              <div className="actions">
                <button type="button" disabled={missingRequired} onClick={() => submit('test')}>
                  Test Connection
                </button>
                <button className="primary" disabled={missingRequired}>
                  Save Settings
                </button>
              </div>
              {busy && <p role="status">Working…</p>}
            </fieldset>
            {feedbackAt('provider')}
          </form>
        </>
      )}
      {settings && (
        <details>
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
