import { useState } from 'react';
import type { ReactNode } from 'react';
import { API_PATHS, PROTOCOL_VERSION } from '@shadow-mind/shared';

export function ServerStatus({
  endpoint,
  version,
  children,
}: {
  endpoint: string;
  version?: string;
  children?: ReactNode;
}) {
  const [status, setStatus] = useState<'unchecked' | 'testing' | 'reachable' | 'unavailable'>(
    'unchecked',
  );
  const [checkedAt, setCheckedAt] = useState<string>();
  const testConnection = async () => {
    setStatus('testing');
    try {
      const response = await fetch(new URL(API_PATHS.health, endpoint), {
        signal: AbortSignal.timeout(5000),
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
      });
      const result = await response.json();
      setStatus(response.ok && result?.status === 'ok' ? 'reachable' : 'unavailable');
    } catch {
      setStatus('unavailable');
    } finally {
      setCheckedAt(new Date().toISOString());
    }
  };
  const diagnostics = () => {
    const payload = {
      application: 'Shadow Mind',
      version: version ?? null,
      protocol: PROTOCOL_VERSION,
      connection: status,
      checkedAt: checkedAt ?? null,
    };
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    );
    const download = document.createElement('a');
    download.href = url;
    download.download = 'shadow-mind-diagnostics.json';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="settings-status">
      <p>
        Backend <code>{new URL(endpoint).origin}</code>
      </p>
      <p role="status" data-connection={status}>
        {
          {
            unchecked: 'Connection not tested.',
            testing: 'Checking the backend…',
            reachable: 'Backend reachable.',
            unavailable: 'Unable to reach your server.',
          }[status]
        }
      </p>
      {checkedAt && <p>Last checked: {new Date(checkedAt).toLocaleString()}</p>}
      <div className="history-actions actions">
        <button type="button" disabled={status === 'testing'} onClick={() => void testConnection()}>
          Test server connection
        </button>
      </div>
      <details>
        <summary>Troubleshooting and about</summary>
        {version && <p>Extension version {version}</p>}
        <p>
          Diagnostics contain application and protocol versions, connection status and test time.
        </p>
        <div className="actions">
          <button type="button" disabled={status === 'testing'} onClick={diagnostics}>
            Download diagnostics
          </button>
        </div>
        {children}
      </details>
    </div>
  );
}
