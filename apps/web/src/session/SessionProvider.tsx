import { createContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { applyLiveDelta, LIMITS } from '@shadow-mind/shared';
import type {
  CaptureState,
  LiveSnapshot,
  ServerEvent,
  SessionSnapshot,
  ViewerSessionResponse,
} from '@shadow-mind/shared';
import { pairSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';

type State = {
  phase: 'unpaired' | 'connecting' | 'connected' | 'reconnecting';
  capture: CaptureState | null;
  live: LiveSnapshot | null;
  notice: string;
  ending: boolean;
};
const initial: State = { phase: 'unpaired', capture: null, live: null, notice: '', ending: false };
export const SessionContext = createContext<
  | (State & {
      pair: (code: string) => Promise<void>;
      disconnect: () => Promise<void>;
    })
  | null
>(null);

const freshCode = 'Get a fresh pairing code from the extension.';
const cleanupUnconfirmed =
  'This viewer was closed. To confirm the session is cleared, choose End or Disconnect in the extension.';

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState(initial);
  const current = useRef(initial);
  const credential = useRef<ViewerSessionResponse | null>(null);
  const client = useRef<RealtimeClient | null>(null);
  const pairing = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const attempts = useRef(0);
  const revision = useRef(-1);
  const syncTarget = useRef(-1);
  const syncingLive = useRef<RealtimeClient | null>(null);
  const liveSyncTarget = useRef(-1);
  const syncing = useRef<RealtimeClient | null>(null);

  function patch(change: Partial<State>) {
    current.current = { ...current.current, ...change };
    setState(current.current);
  }
  function release() {
    pairing.current?.abort();
    pairing.current = null;
    client.current?.close();
    client.current = null;
    credential.current = null;
    clearTimeout(expiry.current);
    clearTimeout(retryTimer.current);
    attempts.current = 0;
    revision.current = -1;
    syncTarget.current = -1;
    syncing.current = null;
    syncingLive.current = null;
    liveSyncTarget.current = -1;
  }
  function finish(notice = '') {
    release();
    patch({ ...initial, notice });
  }
  useEffect(() => {
    const onHide = () => finish('Viewer closed. Pair again to view a session.');
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      release();
      current.current = initial;
    };
  }, []);

  function lost(socket: RealtimeClient) {
    if (client.current !== socket) return;
    socket.close();
    client.current = null;
    if (current.current.ending) {
      finish(cleanupUnconfirmed);
      return;
    }
    const issued = credential.current;
    if (current.current.phase === 'connecting') {
      finish(`Connection could not be established. ${freshCode}`);
      return;
    }
    const delay = LIMITS.reconnectDelaysMs[attempts.current];
    if (delay === undefined || !issued || Date.now() + delay >= issued.expiresAt) {
      finish(`Connection lost. ${freshCode}`);
      return;
    }
    patch({ phase: 'reconnecting', capture: null, notice: '' });
    attempts.current++;
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      if (credential.current === issued && current.current.phase === 'reconnecting')
        void connect(issued);
    }, delay);
  }

  function applyLive(live: LiveSnapshot) {
    if (!current.current.live || live.revision > current.current.live.revision) patch({ live });
  }

  function readCapture(snapshot: SessionSnapshot, issued: ViewerSessionResponse) {
    if (snapshot.sessionId !== issued.sessionId || snapshot.expiresAt <= Date.now())
      throw new Error('UNAUTHENTICATED');
    revision.current = snapshot.revision;
    patch({ capture: snapshot.captureState });
  }

  async function syncCapture(socket: RealtimeClient, issued: ViewerSessionResponse) {
    if (syncing.current === socket) return;
    syncing.current = socket;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const event = await socket.request({ type: 'session.sync' });
        if (client.current !== socket) return;
        if (event.type !== 'session.snapshot') throw new Error('Invalid snapshot');
        if (event.snapshot.revision < syncTarget.current) continue;
        readCapture(event.snapshot, issued);
        syncTarget.current = -1;
        return;
      }
      throw new Error('Stale snapshot');
    } catch (error) {
      if (client.current !== socket) return;
      if (error instanceof Error && error.message === 'UNAUTHENTICATED')
        finish(`Session unavailable. ${freshCode}`);
      else lost(socket);
    } finally {
      if (syncing.current === socket) syncing.current = null;
    }
  }

  async function syncLive(socket: RealtimeClient) {
    if (syncingLive.current === socket) return;
    syncingLive.current = socket;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const event = await socket.request({ type: 'live.sync' });
        if (client.current !== socket) return;
        if (event.type !== 'live.snapshot') throw new Error('Invalid live session');
        applyLive(event.live);
        if ((current.current.live?.revision ?? -1) >= liveSyncTarget.current) return;
      }
      throw new Error('Stale live session');
    } catch {
      lost(socket);
    } finally {
      if (syncingLive.current === socket) {
        syncingLive.current = null;
        liveSyncTarget.current = -1;
      }
    }
  }

  function receive(socket: RealtimeClient, issued: ViewerSessionResponse, event: ServerEvent) {
    if (client.current !== socket || credential.current !== issued) return;
    if (event.type === 'session.ended') {
      finish(event.reason === 'expired' ? 'Session expired.' : 'Session ended.');
    } else if (event.type === 'error' && event.error.code === 'UNAUTHENTICATED') {
      finish(`Session access has ended. ${freshCode}`);
    } else if (event.type === 'live.snapshot') {
      applyLive(event.live);
    } else if (event.type === 'live.delta') {
      const live = current.current.live;
      const updated = live && applyLiveDelta(live, event.delta);
      if (updated) applyLive(updated);
      else {
        liveSyncTarget.current = Math.max(liveSyncTarget.current, event.delta.revision);
        void syncLive(socket);
      }
    } else if ('revision' in event && event.revision > revision.current) {
      if (syncing.current === socket || event.revision !== revision.current + 1) {
        syncTarget.current = Math.max(syncTarget.current, event.revision);
        void syncCapture(socket, issued);
      } else {
        revision.current = event.revision;
        if (event.type === 'capture.updated') patch({ capture: event.state });
      }
    }
  }

  async function connect(issued: ViewerSessionResponse) {
    if (issued.expiresAt <= Date.now()) {
      finish('Session expired.');
      return;
    }
    client.current?.close();
    revision.current = -1;
    syncTarget.current = -1;
    const socket = new RealtimeClient(
      (event) => receive(socket, issued, event),
      () => lost(socket),
    );
    client.current = socket;
    try {
      const auth = await socket.connect(issued.token);
      if (client.current !== socket) return;
      readCapture(auth.snapshot, issued);
      const event = await socket.request({ type: 'live.sync' });
      if (client.current !== socket) return;
      if (event.type !== 'live.snapshot') throw new Error('Invalid live session');
      applyLive(event.live);
      attempts.current = 0;
      patch({ phase: 'connected', notice: '' });
    } catch (error) {
      if (client.current !== socket) return;
      if (error instanceof Error && error.message === 'UNAUTHENTICATED')
        finish(`Session unavailable. ${freshCode}`);
      else lost(socket);
    }
  }

  async function pair(code: string) {
    if (current.current.phase !== 'unpaired') return;
    const controller = new AbortController();
    pairing.current = controller;
    patch({ phase: 'connecting', notice: '' });
    try {
      const issued = await pairSession(code, controller.signal);
      if (pairing.current !== controller) return;
      credential.current = issued;
      expiry.current = setTimeout(
        () => finish('Session expired.'),
        Math.max(0, issued.expiresAt - Date.now()),
      );
      await connect(issued);
    } catch (error) {
      if (pairing.current !== controller) return;
      finish(
        error instanceof Error && error.message === 'RATE_LIMITED'
          ? 'Too many attempts. Wait a minute and try again.'
          : error instanceof Error && error.message === 'PAIRING_UNAVAILABLE'
            ? 'This code is unavailable. Check it or get a new code from the extension.'
            : 'Unable to connect. Check your connection and try again.',
      );
    } finally {
      if (pairing.current === controller) pairing.current = null;
    }
  }

  async function disconnect() {
    if (current.current.ending) return;
    const socket = client.current;
    const issued = credential.current;
    if (!socket?.ready) {
      finish(cleanupUnconfirmed);
      return;
    }
    patch({ ending: true, notice: '' });
    try {
      await socket.request({ type: 'session.end' });
      if (credential.current === issued) finish('Session ended.');
    } catch {
      if (credential.current === issued) finish(cleanupUnconfirmed);
    }
  }
  return (
    <SessionContext.Provider value={{ ...state, pair, disconnect }}>
      {children}
    </SessionContext.Provider>
  );
}
