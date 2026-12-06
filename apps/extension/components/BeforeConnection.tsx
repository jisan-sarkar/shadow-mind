import { useEffect, useRef, useState } from 'react';
import type { KnowledgeCatalog } from '@shadow-mind/shared';
import type { KeyboardEvent } from 'react';

export type Readiness = 'ready' | 'setup' | 'checking' | 'offline' | 'ai-unavailable';
type IconName =
  | 'spark'
  | 'folder'
  | 'software'
  | 'interview'
  | 'meetings'
  | 'learning'
  | 'presentations'
  | 'chevron'
  | 'check'
  | 'external'
  | 'arrow'
  | 'shield'
  | 'alert'
  | 'refresh'
  | 'history'
  | 'wrench'
  | 'help'
  | 'settings'
  | 'menu';

const paths: Record<IconName, string> = {
  spark: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  folder: 'M3 6h7l2 2h9v12H3z',
  software: 'M8 6 2 12l6 6m8-12 6 6-6 6m-3-15-2 18',
  interview: 'M3 7h18v13H3zM8 7V4h8v3M3 12h18m-11 0v2h4v-2',
  meetings:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m11-13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm9 13v-2a4 4 0 0 0-3-4m-3-11a4 4 0 0 1 0 8',
  learning: 'M2 10l10-5 10 5-10 5-10-5Zm4 2v5c3 3 9 3 12 0v-5m4-2v7',
  presentations: 'M3 4h18v13H3zM12 17v5m-5 0 5-5 5 5M7 13l3-3 3 2 4-5',
  chevron: 'M6 9l6 6 6-6',
  check: 'm5 12 4 4L19 6',
  external: 'M14 4h6v6m0-6-9 9M18 13v6H5V6h6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z',
  alert: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m0-15v6m0 4h.01',
  refresh: 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  wrench: 'M14 6a5 5 0 0 0-6 6l-6 6 4 4 6-6a5 5 0 0 0 6-6l-3 3-4-4 3-3',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m-3-13a3 3 0 1 1 5 2c-1.5 1-2 1.5-2 3m0 4h.01',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l.8 2.5 2.6 1.5 2.6-.6 2 3.5-1.8 2v2.2l1.8 2-2 3.5-2.6-.6-2.6 1.5L15 23H9l-.8-2.5-2.6-1.5-2.6.6-2-3.5 1.8-2v-2.2L1 10l2-3.5 2.6.6 2.6-1.5Z',
  menu: 'M5 12h.01M12 12h.01M19 12h.01',
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const labels = {
  ready: ['Ready', 'good'],
  setup: ['Needs setup', 'warn'],
  checking: ['Checking…', 'pending'],
  offline: ['Offline', 'bad'],
  'ai-unavailable': ['AI unavailable', 'bad'],
} as const;

export type ProfilePresentation = {
  icon: 'software' | 'interview' | 'meetings' | 'learning' | 'presentations' | 'folder';
  description: string;
  starter?: boolean;
};

export function BeforeConnection({
  readiness,
  server,
  configuration,
  library,
  profilePresentation,
  readinessNote = 'Readiness reflects the last connection check.',
  profileId,
  onProfile,
  onCreate,
  onSettings,
  onConfigure,
  onTroubleshooting,
  onAbout,
  onHistory,
  onManageProfiles,
  onRetry,
  onCompanion,
  error,
  busy,
}: {
  readiness: Readiness;
  server: 'checking' | 'reachable' | 'unavailable';
  configuration:
    'checking' | 'configured' | 'missing' | 'unavailable' | 'disabled' | 'provider-unavailable';
  library: KnowledgeCatalog | undefined;
  profilePresentation?: Readonly<Record<string, ProfilePresentation>>;
  readinessNote?: string;
  profileId: string | null;
  onProfile: (id: string | null) => void;
  onCreate: () => void;
  onSettings: () => void;
  onConfigure: () => void;
  onTroubleshooting: () => void;
  onAbout: () => void;
  onHistory: () => void;
  onManageProfiles?: () => void;
  onRetry: () => void;
  onCompanion: () => void;
  error: string;
  busy: boolean;
}) {
  const [panel, setPanel] = useState<'details' | 'menu' | 'profiles' | null>(null);
  const detailsButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const profileButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [label, tone] = labels[readiness];
  const general = {
    id: '',
    name: 'General assistance',
    icon: 'spark' as IconName,
    description: 'Start without additional profile context.',
    starter: true,
  };
  const saved = (library?.profiles ?? []).map(({ id, name }) => ({
    id,
    name,
    icon: profilePresentation?.[id]?.icon ?? ('folder' as IconName),
    description:
      profilePresentation?.[id]?.description ?? 'Use the selected saved context profile.',
    starter: profilePresentation?.[id]?.starter ?? false,
  }));
  const starters = [general, ...saved.filter(({ starter }) => starter)];
  const custom = saved.filter(({ starter }) => !starter);
  const profiles = [...starters, ...custom];
  const chosen = profiles.find(({ id }) => id === profileId) ?? general;
  const aiLabel =
    server !== 'reachable' || configuration === 'checking'
      ? 'Not verified'
      : configuration === 'configured'
        ? 'Configured'
        : configuration === 'missing'
          ? 'Required'
          : configuration === 'disabled'
            ? 'Disabled'
            : configuration === 'provider-unavailable'
              ? 'Provider unavailable'
              : 'Configuration unavailable';

  useEffect(() => {
    if (!panel) return;
    const trigger =
      panel === 'details' ? detailsButton : panel === 'menu' ? menuButton : profileButton;
    const outside = (event: Event) => {
      if (!(event.target instanceof Node)) return;
      if (
        !trigger.current?.contains(event.target) &&
        !root.current
          ?.querySelector('[data-readiness-panel="' + panel + '"]')
          ?.contains(event.target)
      )
        setPanel(null);
    };
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPanel(null);
        trigger.current?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [panel]);

  useEffect(() => {
    if (panel !== 'profiles') return;
    typed.current = { text: '', at: 0 };
    const selected = options.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    selected?.focus({ preventScroll: true });
    selected?.scrollIntoView({ block: 'nearest' });
  }, [panel]);

  function choose(id: string) {
    onProfile(id || null);
    setPanel(null);
    profileButton.current?.focus();
  }

  function handleOptions(event: KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(
      options.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [],
    );
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (event.key === 'ArrowDown') next = Math.min(index + 1, items.length - 1);
    else if (event.key === 'ArrowUp') next = Math.max(index - 1, 0);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'Enter' || event.key === ' ') {
      if (index >= 0) choose(profiles[index]!.id);
      event.preventDefault();
      return;
    } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      const query =
        (now - typed.current.at > 700 ? '' : typed.current.text) + event.key.toLowerCase();
      typed.current = { text: query, at: now };
      next = profiles.findIndex(({ name }) => name.toLowerCase().startsWith(query));
    } else if (event.key === 'Tab') {
      setPanel(null);
      profileButton.current?.focus();
      return;
    } else return;
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
    items[next]?.scrollIntoView({ block: 'nearest' });
  }

  function renderOption({ id, name, icon }: (typeof profiles)[number]) {
    return (
      <div
        key={id}
        role="option"
        aria-selected={chosen.id === id}
        tabIndex={-1}
        onClick={() => choose(id)}
        className="pre-option"
      >
        <Icon name={icon} />
        <span>{name}</span>
        {chosen.id === id && <Icon name="check" />}
      </div>
    );
  }

  const toggle = (next: typeof panel) => setPanel((previous) => (previous === next ? null : next));
  const companion = (
    <button type="button" className="quiet pre-secondary" onClick={onCompanion}>
      Open Web Companion <Icon name="external" />
    </button>
  );

  return (
    <main className="popup pre-session" ref={root}>
      <header className="pre-header">
        <div className="pre-brand">
          <svg className="pre-brand-mark" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="18" fill="#f1f1f2" />
            <path
              d="M32 12 52 32 32 52 12 32Z M32 22 22 32 32 42 42 32Z"
              fill="#242425"
              fillRule="evenodd"
            />
          </svg>
          <strong>Shadow Mind</strong>
        </div>
        <div className="pre-header-actions">
          <button
            type="button"
            className={'pre-status ' + tone}
            ref={detailsButton}
            aria-label={label + '. View readiness details'}
            aria-expanded={panel === 'details'}
            aria-controls="pre-details"
            onClick={() => toggle('details')}
          >
            <i aria-hidden="true" />
            {label}
          </button>
          <button
            type="button"
            className="icon"
            aria-label="Settings"
            title="Settings"
            onClick={onSettings}
          >
            <Icon name="settings" />
          </button>
          <button
            type="button"
            className="icon"
            ref={menuButton}
            aria-label="More actions"
            title="More actions"
            aria-expanded={panel === 'menu'}
            aria-controls="pre-menu"
            onClick={() => toggle('menu')}
          >
            <Icon name="menu" />
          </button>
        </div>
      </header>
      <div
        id="pre-details"
        className="pre-details"
        data-readiness-panel="details"
        hidden={panel !== 'details'}
      >
        <div>
          <span>Server connection</span>
          <span className={server === 'reachable' ? 'good' : server === 'unavailable' ? 'bad' : ''}>
            {server === 'reachable'
              ? 'Available'
              : server === 'unavailable'
                ? 'Unavailable'
                : 'Checking…'}
          </span>
        </div>
        <div>
          <span>AI configuration</span>
          <span
            className={
              aiLabel === 'Configured'
                ? 'good'
                : aiLabel === 'Required'
                  ? 'warn'
                  : aiLabel === 'Not verified'
                    ? ''
                    : 'bad'
            }
          >
            {aiLabel}
          </span>
        </div>
        <small className="pre-readiness-note">{readinessNote}</small>
      </div>
      <nav
        id="pre-menu"
        className="pre-menu"
        aria-label="More actions"
        data-readiness-panel="menu"
        hidden={panel !== 'menu'}
      >
        <button
          type="button"
          onClick={() => {
            setPanel(null);
            onHistory();
          }}
        >
          <Icon name="history" /> Session history
        </button>
        <button
          type="button"
          onClick={() => {
            setPanel(null);
            onTroubleshooting();
          }}
        >
          <Icon name="wrench" /> Troubleshooting
        </button>
        <button
          type="button"
          onClick={() => {
            setPanel(null);
            onAbout();
          }}
        >
          <Icon name="help" /> About &amp; Help
        </button>
      </nav>
      <section className="pre-content">
        {readiness === 'ready' ? (
          <>
            <div className="pre-heading">
              <h2>Start a session</h2>
              <p>Choose a context profile.</p>
            </div>
            <div className="pre-profile">
              <div className="pre-profile-label">
                <label id="pre-profile-label" htmlFor="pre-profile-trigger">
                  Context profile
                </label>
                {onManageProfiles && (
                  <button type="button" className="pre-manage" onClick={onManageProfiles}>
                    Manage profiles <Icon name="external" />
                  </button>
                )}
              </div>
              <button
                type="button"
                id="pre-profile-trigger"
                ref={profileButton}
                className="pre-select"
                aria-labelledby="pre-profile-label pre-profile-value"
                aria-describedby="pre-profile-help"
                aria-expanded={panel === 'profiles'}
                aria-haspopup="listbox"
                aria-controls="pre-profiles"
                onClick={() => toggle('profiles')}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    if (panel === 'profiles') {
                      options.current
                        ?.querySelector<HTMLElement>('[aria-selected="true"]')
                        ?.focus();
                    } else {
                      setPanel('profiles');
                    }
                  }
                }}
              >
                <span className="pre-selected">
                  <Icon name={chosen.icon} />
                  <span id="pre-profile-value">{chosen.name}</span>
                </span>
                <Icon name="chevron" />
              </button>
              <div
                id="pre-profiles"
                className="pre-options"
                role="listbox"
                aria-labelledby="pre-profile-label"
                data-readiness-panel="profiles"
                ref={options}
                hidden={panel !== 'profiles'}
                onKeyDown={handleOptions}
              >
                <div className="pre-group" role="presentation">
                  Starter profiles
                </div>
                {starters.map(renderOption)}
                {custom.length > 0 && (
                  <>
                    <div className="pre-group" role="presentation">
                      Your profiles
                    </div>
                    {custom.map(renderOption)}
                  </>
                )}
              </div>
              <p id="pre-profile-help" className="pre-helper" aria-live="polite">
                {chosen.description}
              </p>
            </div>
            <div className="pre-actions">
              <button type="button" className="primary" disabled={busy} onClick={onCreate}>
                Create session
              </button>
              {companion}
            </div>
          </>
        ) : readiness === 'setup' ? (
          <>
            <div className="pre-heading">
              <h2>Configure your AI provider</h2>
              <p>Connect an AI provider before starting your first session.</p>
            </div>
            <div className="pre-setup-note">
              <Icon name="shield" />
              <div>
                <strong>One-time setup</strong>
                <p>Your configuration is securely saved for future sessions.</p>
              </div>
            </div>
            <div className="pre-actions">
              <button type="button" className="primary" onClick={onConfigure}>
                Configure AI <Icon name="arrow" />
              </button>
              {companion}
            </div>
          </>
        ) : readiness === 'checking' ? (
          <>
            <div className="pre-checking" role="status">
              <span className="pre-spinner" aria-hidden="true" />
              <h2>Checking connection…</h2>
              <p>Checking your server connection and AI configuration.</p>
            </div>
            <div className="pre-progress" aria-hidden="true" />
          </>
        ) : (
          <>
            <div className="pre-heading">
              <h2>{readiness === 'offline' ? 'Server unavailable' : 'AI unavailable'}</h2>
              <p>
                {readiness === 'offline'
                  ? 'Shadow Mind couldn’t connect to your server. Check that it’s running and try again.'
                  : configuration === 'disabled'
                    ? 'Your server is reachable, but AI assistance is disabled. Check your configuration and try again.'
                    : configuration === 'provider-unavailable'
                      ? 'Your server is reachable, but the AI provider is unavailable. Check your configuration and try again.'
                      : 'Your server is reachable, but AI configuration could not be checked. Check your configuration and try again.'}
              </p>
            </div>
            <div className="pre-error">
              {readiness === 'offline' && (
                <strong>
                  <Icon name="alert" /> Connection failed
                </strong>
              )}
              <p>Your saved AI configuration and preferences are unchanged.</p>
            </div>
            <div className="pre-actions">
              {readiness === 'offline' ? (
                <button type="button" className="primary" onClick={onRetry}>
                  <Icon name="refresh" /> Retry connection
                </button>
              ) : (
                <button type="button" className="primary" onClick={onConfigure}>
                  Configure AI
                </button>
              )}
              <button type="button" className="quiet pre-secondary" onClick={onTroubleshooting}>
                Troubleshooting <Icon name="wrench" />
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="pre-helper" role="alert">
            {error}
          </p>
        )}
      </section>
    </main>
  );
}
