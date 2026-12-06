import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { API_PATHS, PROTOCOL_VERSION } from '@shadow-mind/shared';

const root = 'https://github.com/jisan-sarkar/shadow-mind';
const icons = {
  shield: 'M12 3 3 7v5c0 5 4 8 9 10 5-2 9-5 9-10V7zM8 12l3 3 5-6',
  database: 'M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0M3 6v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0',
  history: 'M3 12a9 9 0 1 0 3-7M3 4v6h6M12 7v5l3 2',
  folder: 'M3 6h7l2 2h9v12H3z',
  cpu: 'M6 6h12v12H6zM9 9h6v6H9zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3',
  drive: 'M5 5h14l3 10v4H2v-4zM2 15h20M6 17h1m3 0h1',
  key: 'M14 4a5 5 0 1 0 0 10 5 5 0 0 0 0-10M10 13l-7 7h4v-3h3v-3',
  wrench: 'M15 3a5 5 0 0 0-6 7L3 16a3 3 0 0 0 4 4l6-6a5 5 0 0 0 7-6l-4 4-4-4z',
  circle: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18',
  check: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M7 12l3 3 7-7',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v6m0 3h.01',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v5l4 2',
  loader: 'M12 3a9 9 0 1 1-9 9',
  refresh: 'M20 8a9 9 0 0 0-15-2L3 9m0-6v6h6M4 16a9 9 0 0 0 15 2l2-3m0 6v-6h-6',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M10 12l-2 2 2 2m4-4 2 2-2 2',
  github: 'M12 3a9 9 0 1 0 0 18M8 20v-3c-3 0-4-2-4-3m12 6v-4c0-1-1-2-2-2 4-1 5-3 4-6l-1-3-3 1h-4L7 5 6 8c-1 3 0 5 4 6-1 0-2 1-2 2',
  package: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10M7 5l10 5',
  bug: 'M8 8h8l2 4v5a6 6 0 0 1-12 0v-5zM9 8l-2-4m8 4 2-4M3 10l3 3m15-3-3 3M3 17h3m12 0h3M12 12v8',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 11v5m0-9h.01',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  book: 'M3 5h5a4 4 0 0 1 4 4v12a4 4 0 0 0-4-4H3zM21 5h-5a4 4 0 0 0-4 4v12a4 4 0 0 1 4-4h5z',
  external: 'M14 3h7v7m0-7L10 14M10 3H3v18h18v-7',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  chevron: 'm6 9 6 6 6-6',
  x: 'M6 6l12 12M18 6 6 18',
} as const;

export function SupportIcon({ name }: { name: keyof typeof icons }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icons[name]} />
    </svg>
  );
}

function SupportLink({
  path,
  label,
  icon = 'book',
  description,
}: {
  path: string;
  label: string;
  icon?: keyof typeof icons;
  description?: string;
}) {
  return (
    <a className="b12-row b12-link" href={root + path} target="_blank" rel="noopener noreferrer">
      <SupportIcon name={icon} />
      <span className="b12-row-copy">
        <strong>{label}</strong>
        {description && <small>{description}</small>}
      </span>
      <SupportIcon name="external" />
    </a>
  );
}

type Connection = 'unchecked' | 'testing' | 'reachable' | 'timeout' | 'unavailable';
const statuses: Record<Connection, [keyof typeof icons, string, string]> = {
  unchecked: ['circle', 'Connection not tested.', 'Run a test to check connectivity.'],
  testing: ['loader', 'Checking backend…', 'Waiting for the health-check response.'],
  reachable: ['check', 'Backend reachable.', 'The server health check succeeded.'],
  timeout: ['clock', 'Connection timed out.', 'The request exceeded its five-second timeout.'],
  unavailable: [
    'alert',
    'Backend unavailable.',
    'The configured server did not return a successful health response.',
  ],
};

export function Troubleshooting({
  endpoint,
  version,
  about,
}: {
  endpoint: string;
  version: string;
  about: ReactNode;
}) {
  const [status, setStatus] = useState<Connection>('unchecked');
  const [checkedAt, setCheckedAt] = useState<string>();
  const [copyNotice, setCopyNotice] = useState('');
  const [downloadNotice, setDownloadNotice] = useState('');
  const current = useRef<AbortController | null>(null);
  const address = useRef<HTMLInputElement>(null);
  // Display the origin only. Never reveal userinfo, query parameters or tokens.
  const origin = new URL(endpoint).origin;
  useEffect(
    () => () => {
      current.current?.abort();
      current.current = null;
    },
    [],
  );
  async function test() {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    const timeout = AbortSignal.timeout(5000);
    setStatus('testing');
    setCheckedAt(undefined);
    setDownloadNotice('');
    try {
      const response = await fetch(new URL(API_PATHS.health, endpoint), {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([request.signal, timeout]),
      });
      const value: unknown = response.ok ? await response.json() : null;
      if (current.current !== request) return;
      setStatus(
        response.ok &&
          value !== null &&
          typeof value === 'object' &&
          'status' in value &&
          value.status === 'ok'
          ? 'reachable'
          : 'unavailable',
      );
    } catch {
      if (current.current !== request) return;
      setStatus(timeout.aborted ? 'timeout' : 'unavailable');
    } finally {
      if (current.current === request) {
        current.current = null;
        setCheckedAt(new Date().toISOString());
      }
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(origin);
      setCopyNotice('Address copied.');
    } catch {
      address.current?.focus();
      address.current?.select();
      setCopyNotice('Clipboard unavailable. Copy the selected address manually.');
    }
  }
  function download() {
    if (current.current) return;
    // Strict allowlist: no endpoint, credentials, user identifiers or session content.
    const payload = {
      application: 'Shadow Mind',
      version,
      protocol: PROTOCOL_VERSION,
      connection: status,
      checkedAt: checkedAt ?? null,
    };
    let url: string | undefined;
    try {
      url = URL.createObjectURL(
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'shadow-mind-diagnostics.json';
      link.click();
      setDownloadNotice('Diagnostic download requested.');
    } catch {
      setDownloadNotice('Could not download diagnostics. Try again.');
    } finally {
      if (url) {
        const objectUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }
  const [icon, title, description] = statuses[status];
  return (
    <section className="b12-support" aria-labelledby="about">
      <header className="b12-heading">
        <span className="b12-mark">
          <SupportIcon name="wrench" />
        </span>
        <div>
          <h2 id="about">Troubleshooting</h2>
          <p>Check connectivity and resolve common issues.</p>
        </div>
      </header>
      <section className="b12-panel" aria-labelledby="b12-server">
        <h3 id="b12-server">Server connection</h3>
        <div className="b12-field">
          <label htmlFor="b12-address">Backend address</label>
          <div className="b12-address">
            <input
              ref={address}
              id="b12-address"
              readOnly
              value={origin}
              onClick={(event) => event.currentTarget.select()}
            />
            <button type="button" aria-label="Copy backend address" onClick={() => void copy()}>
              <SupportIcon name="copy" /> Copy
            </button>
          </div>
          <small>Configured at build time · read-only</small>
          <span className="b12-feedback" role="status">
            {copyNotice}
          </span>
        </div>
        <div className="b12-status" data-state={status} data-connection={status} role="status">
          <SupportIcon name={icon} />
          <div className="b12-row-copy">
            <strong>{title}</strong>
            <small>{description}</small>
            {checkedAt && <small>Last checked: {new Date(checkedAt).toLocaleString()}</small>}
          </div>
        </div>
        {(status === 'timeout' || status === 'unavailable') && (
          <div className="b12-recovery">
            <strong>Check the following</strong>
            <ul>
              <li>The backend service is running.</li>
              <li>The configured server address is correct.</li>
              <li>Your network permits the connection.</li>
            </ul>
          </div>
        )}
        <button
          type="button"
          className="primary b12-test"
          disabled={status === 'testing'}
          onClick={() => void test()}
        >
          <SupportIcon name={status === 'testing' ? 'loader' : 'refresh'} />
          {status === 'testing'
            ? 'Testing…'
            : status === 'unchecked'
              ? 'Test server connection'
              : 'Test again'}
        </button>
        <small>
          Connection testing does not start a session or activate capture. Server health does not
          verify your AI provider.
        </small>
      </section>
      <details className="b12-panel b12-diagnostics">
        <summary>
          <SupportIcon name="file" />
          <span className="b12-row-copy">
            <strong>Diagnostics</strong>
            <small>Export connection diagnostics</small>
          </span>
          <SupportIcon name="chevron" />
        </summary>
        <div className="b12-diagnostic-body">
          <strong>Included in the export</strong>
          <dl className="b12-diagnostic-fields">
            {[
              ['Application', 'Shadow Mind'],
              ['Extension version', version],
              ['Protocol version', String(PROTOCOL_VERSION)],
              ['Connection status', status],
              ['Test time', checkedAt ? new Date(checkedAt).toLocaleString() : 'Not tested'],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p className="b12-hint">
            No API keys, admin tokens, backend address, transcripts, screenshots, audio, documents
            or conversation content. This file is generated locally and is not uploaded.
          </p>
          <button type="button" disabled={status === 'testing'} onClick={download}>
            <SupportIcon name="download" /> Download diagnostics
          </button>
          {downloadNotice && <small role="status">{downloadNotice}</small>}
        </div>
      </details>
      <SupportLink
        path="/blob/dev/docs/integration.md"
        label="Server setup guide"
        description="Configuration and integration help"
      />
      {about}
    </section>
  );
}

export function AboutHelp({
  version,
  initiallyOpen = false,
}: {
  version: string;
  initiallyOpen?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (initiallyOpen && !dialog.current?.open) dialog.current?.showModal();
  }, [initiallyOpen]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="b12-about-trigger"
        onClick={() => dialog.current?.showModal()}
      >
        About &amp; Help
      </button>
      <dialog
        ref={dialog}
        className="b12-about-dialog"
        aria-labelledby="b12-about-title"
        onClose={() => trigger.current?.focus()}
      >
        <div className="b12-about-head">
          <h2 id="b12-about-title">About &amp; Help</h2>
          <button
            type="button"
            className="icon"
            aria-label="Close About & Help"
            onClick={() => dialog.current?.close()}
          >
            <SupportIcon name="x" />
          </button>
        </div>
        <div className="b12-about-brand">
          <img src="/logo.svg" width="60" height="60" alt="" />
          <strong>Shadow Mind</strong>
          <small>Extension version {version}</small>
          <p>AI assistance for authorized sessions.</p>
        </div>
        <div className="b12-about-links">
          <SupportLink path="/blob/dev/docs/extension.md" label="User documentation" />
          <SupportLink path="" label="Project repository" icon="github" />
          <SupportLink path="/releases" label="Release notes" icon="package" />
          <SupportLink
            path="/blob/dev/docs/privacy.md"
            label="Privacy documentation"
            icon="shield"
          />
          <SupportLink path="/issues" label="Report an issue" icon="bug" />
        </div>
      </dialog>
    </>
  );
}
