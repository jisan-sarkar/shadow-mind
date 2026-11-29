import type { SessionStatus } from '../session/session-state';
import { mayCapture } from '../session/session-state';
import type { PopupCommand } from '../lib/messaging';
export function CaptureControls({
  status,
  busy,
  run,
}: {
  status: SessionStatus;
  busy: boolean;
  run: (command: PopupCommand) => void;
}) {
  const canStart = !busy && mayCapture(status, Date.now()) && status.capture !== 'active';
  return (
    <section>
      <h2>Capture controls</h2>
      <div className="actions">
        <button disabled={!canStart} onClick={() => run({ type: 'start' })}>
          Start tab audio
        </button>
        <button disabled={!canStart} onClick={() => run({ type: 'frame' })}>
          Share one tab frame
        </button>
        <button disabled={!canStart} onClick={() => run({ type: 'caption' })}>
          Share selected caption
        </button>
        <button disabled={status.phase === 'idle'} onClick={() => run({ type: 'pause' })}>
          Pause capture
        </button>
        <button
          disabled={busy || status.phase !== 'disconnected'}
          onClick={() => run({ type: 'reconnect' })}
        >
          Reconnect
        </button>
        <button disabled={status.phase === 'idle'} onClick={() => run({ type: 'end' })}>
          End session
        </button>
      </div>
    </section>
  );
}
