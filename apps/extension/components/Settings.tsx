import type { ReactNode } from 'react';
import { SERVER_URL } from '../lib/api';
export function Settings({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  return (
    <section className="stack" aria-label="Settings">
      <h2>Settings</h2>
      {children}
      <div className="settings-detail muted">
        <p>
          Server <code>{SERVER_URL}</code>
        </p>
        <p>
          {enabled
            ? 'Media available for authorized sessions.'
            : 'Media is disabled in this build.'}
        </p>
      </div>
    </section>
  );
}
