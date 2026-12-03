import { useEffect, useRef, useState } from 'react';
import { aiProviders } from '@shadow-mind/shared';
import type {
  AiProvider,
  AiSettings,
  AiSettingsCommand,
  SpeechProviderId,
} from '@shadow-mind/shared';
import { changeAiSettings, readAiCapabilities, readAiSettings } from '../../lib/ai-settings';
import { themes, useExtensionTheme } from '../../lib/theme';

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
}: {
  provider: AiProvider;
  status: AiSettings['credentials'][AiProvider];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const { name, keys } = providers[provider];
  return (
    <div className="field">
      <label htmlFor={`key-${provider}`}>{name} API key</label>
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
        />
        <button
          type="button"
          disabled={!value || disabled}
          aria-pressed={visible}
          aria-label={`${visible ? 'Hide' : 'Show'} ${name} API key`}
          onClick={() => setVisible(!visible)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      <div className="key-meta">
        <span id={`status-${provider}`}>{credentialLabels[status]}</span>
        <a href={keys} target="_blank" rel="noreferrer">
          Get {name} API key
        </a>
      </div>
    </div>
  );
}

function availableKey(status: AiSettings['credentials'][AiProvider]) {
  return status === 'saved' || status === 'environment';
}

export default function App() {
  const { theme, selectTheme } = useExtensionTheme();
  const [capabilities, setCapabilities] = useState<AiSettings['capabilities']>();
  const [settings, setSettings] = useState<AiSettings>();
  const [primary, setPrimary] = useState<AiProvider>('groq');
  const [speech, setSpeech] = useState<SpeechProviderId | null>(null);
  const [key, setKey] = useState('');
  const [speechKey, setSpeechKey] = useState('');
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void readAiCapabilities(controller.signal)
      .then(setCapabilities)
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message);
      });
    return () => {
      controller.abort();
      working.current?.abort();
    };
  }, []);

  async function run(operation: (signal: AbortSignal) => Promise<AiSettings>, success?: string) {
    if (working.current) return;
    const controller = new AbortController();
    working.current = controller;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await operation(controller.signal);
      if (controller.signal.aborted) return;
      setSettings(result);
      setCapabilities(result.capabilities);
      setPrimary(result.primary ?? 'groq');
      setSpeech(result.primary === 'claude' ? result.speech : null);
      setKey('');
      setSpeechKey('');
      if (success) setNotice(success);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'Unable to update AI settings.');
    } finally {
      if (working.current === controller) working.current = null;
      setBusy(false);
    }
  }

  function change(command: AiSettingsCommand, success: string) {
    void run((signal) => changeAiSettings(token, command, signal), success);
  }

  function remove(provider: AiProvider) {
    if (
      settings &&
      window.confirm(
        `Remove the saved key and disable environment fallback for ${providers[provider].name}?`,
      )
    )
      change(
        { action: 'remove', revision: settings.revision, provider },
        'Credential removed for future sessions.',
      );
  }

  return (
    <main>
      <header className="brand">
        <img src="/logo.svg" alt="" width="40" height="40" />
        <div>
          <p>Shadow Mind</p>
          <h1>Settings</h1>
        </div>
      </header>
      <section aria-labelledby="ai">
        <h2 id="ai">AI Configuration</h2>
        {capabilities && (
          <>
            <p className="capabilities">
              <span>Language {capabilities.language ? 'available' : 'unavailable'}</span>
              <span>Captions {capabilities.captions ? 'available' : 'unavailable'}</span>
              <span>Tab audio {capabilities.audio ? 'available' : 'unavailable'}</span>
              <span>Vision {capabilities.vision ? 'available' : 'unavailable'}</span>
            </p>
            {!capabilities.settingsEnabled && (
              <p>Ask the backend operator to enable managed AI settings.</p>
            )}
            {capabilities.configuration === 'unavailable' && (
              <p>
                The backend credential store is unavailable. Check its configuration and
                permissions.
              </p>
            )}
            {capabilities.configuration === 'disabled' && (
              <p>AI is disabled in the backend configuration.</p>
            )}
          </>
        )}
        {!capabilities && !error && <p role="status">Checking the backend…</p>}
        {capabilities?.settingsEnabled && !settings && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void run((signal) => readAiSettings(token.trim(), signal));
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
                change(
                  {
                    action: 'save',
                    revision: settings.revision,
                    primary,
                    speech: primary === 'claude' ? speech : null,
                    ...(key.trim() && { key: key.trim() }),
                    ...(primary === 'claude' &&
                      speech &&
                      speechKey.trim() && { speechKey: speechKey.trim() }),
                  },
                  'Configuration verified and saved for new sessions.',
                );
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
                    value={primary}
                    onChange={(event) => {
                      setPrimary(event.currentTarget.value as AiProvider);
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
                <ProviderKey
                  key={`${primary}-${settings.revision}`}
                  provider={primary}
                  status={settings.credentials[primary]}
                  value={key}
                  onChange={setKey}
                  disabled={busy}
                />
                {availableKey(settings.credentials[primary]) && (
                  <button type="button" onClick={() => remove(primary)}>
                    Remove {providers[primary].name} key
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
                        Claude can still answer from captions and shared images when they are
                        enabled.
                      </p>
                    )}
                    {speech && (
                      <>
                        <ProviderKey
                          key={`${speech}-${settings.revision}`}
                          provider={speech}
                          status={settings.credentials[speech]}
                          value={speechKey}
                          onChange={setSpeechKey}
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
                <button
                  className="primary"
                  disabled={
                    (!key.trim() && !availableKey(settings.credentials[primary])) ||
                    (primary === 'claude' &&
                      !!speech &&
                      !speechKey.trim() &&
                      !availableKey(settings.credentials[speech]))
                  }
                >
                  {busy ? 'Working…' : 'Verify & Save'}
                </button>
              </fieldset>
            </form>
            <div className="actions">
              <button
                disabled={busy}
                onClick={() => void run((signal) => readAiSettings(token, signal))}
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
                      { action: 'reset', revision: settings.revision },
                      'Environment defaults restored for new sessions.',
                    );
                }}
              >
                Reset to environment defaults
              </button>
            </div>
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
      </section>
      <section aria-labelledby="appearance">
        <h2 id="appearance">Appearance</h2>
        <fieldset>
          <legend>Theme</legend>
          <div className="themes">
            {themes.map((choice) => (
              <label key={choice}>
                <input
                  type="radio"
                  name="theme"
                  value={choice}
                  checked={theme === choice}
                  onChange={() =>
                    void selectTheme(choice).catch(() => setError('Could not save appearance.'))
                  }
                />
                {choice[0]!.toUpperCase() + choice.slice(1)}
              </label>
            ))}
          </div>
        </fieldset>
      </section>
      <section aria-labelledby="about">
        <h2 id="about">About &amp; Updates</h2>
        <p>Shadow Mind {chrome.runtime.getManifest().version} · Self-hosted project</p>
        <div className="actions">
          <a href="https://github.com/jisan-sarkar/shadow-mind" target="_blank" rel="noreferrer">
            GitHub repository
          </a>
          <a
            href="https://github.com/jisan-sarkar/shadow-mind/releases"
            target="_blank"
            rel="noreferrer"
          >
            Releases
          </a>
        </div>
        {settings && (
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
                    { action: 'purge', revision: settings.revision },
                    'All saved AI credentials removed. You can now uninstall the extension.',
                  );
              }}
            >
              Remove all saved AI credentials before uninstall
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
