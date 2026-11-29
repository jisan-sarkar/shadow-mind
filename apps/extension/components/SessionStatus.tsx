import type { SessionStatus as Status } from '../session/session-state';
export function SessionStatus({ status }: { status: Status }) {
  return (
    <section aria-live="polite">
      <p>
        Connection: <strong>{status.phase}</strong>
      </p>
      <p>
        Capture: <strong>{status.capture}</strong>
      </p>
      {status.notice && <p>{status.notice}</p>}
    </section>
  );
}
