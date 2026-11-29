import type { SessionSnapshot } from '@shadow-mind/shared';
export function SessionHeader({
  snapshot,
  phase,
}: {
  snapshot: SessionSnapshot | null;
  phase: string;
}) {
  return (
    <header className="session-heading">
      <div>
        <p className="eyebrow">Authorized session</p>
        <h1>Practice workspace</h1>
        <p className="muted">
          Viewer ·{' '}
          {snapshot
            ? `Expires ${new Date(snapshot.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
            : 'No active connection'}
        </p>
      </div>
      <div className="status-group">
        <span className="status-pill" data-ready={phase === 'ready'}>
          {phase === 'ready' ? 'Connected' : phase}
        </span>
        {snapshot && <span className="status-pill">Capture: {snapshot.captureState}</span>}
      </div>
    </header>
  );
}
