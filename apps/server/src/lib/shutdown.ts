import type { FastifyInstance } from 'fastify';

export type CloseOutcome = 'closed' | 'failed' | 'timed_out';

export async function closeWithDeadline(
  close: () => Promise<void>,
  timeoutMs: number,
): Promise<CloseOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<CloseOutcome>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), timeoutMs);
  });
  const closing = Promise.resolve()
    .then(close)
    .then<CloseOutcome, CloseOutcome>(
      () => 'closed',
      () => 'failed',
    );
  try {
    return await Promise.race([closing, deadline]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function registerShutdown(app: FastifyInstance, timeoutMs: number): () => void {
  let closing = false;
  const shutdown = async (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    app.log.info({ event: 'server.shutdown', signal }, 'Shutdown requested');
    const outcome = await closeWithDeadline(() => app.close(), timeoutMs);
    if (outcome !== 'closed') {
      app.log.error({ event: 'server.shutdown_failed', outcome }, 'Shutdown failed');
      process.exit(1);
    }
    app.log.info({ event: 'server.closed' }, 'Server closed');
    // Keep the guard installed until the process exits or the caller unregisters it.
  };
  const onInterrupt = () => {
    void shutdown('SIGINT');
  };
  const onTerminate = () => {
    void shutdown('SIGTERM');
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  return () => {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  };
}
