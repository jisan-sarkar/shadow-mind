export function SessionControls({
  phase,
  busy,
  reconnect,
  end,
  leave,
}: {
  phase: string;
  busy: boolean;
  reconnect: () => void;
  end: () => void;
  leave: () => void;
}) {
  return (
    <div className="actions">
      {phase === 'disconnected' && (
        <button className="primary" onClick={reconnect}>
          Reconnect
        </button>
      )}
      {phase === 'ready' && (
        <button className="danger" disabled={busy} onClick={end}>
          End session
        </button>
      )}
      <button className="secondary" onClick={leave}>
        Leave viewer
      </button>
    </div>
  );
}
