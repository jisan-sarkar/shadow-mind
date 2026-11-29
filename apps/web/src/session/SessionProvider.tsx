import { createContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { SessionSnapshot, ServerEvent, PairSessionResponse } from '@shadow-mind/shared';
import { pairSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import type { ViewerCommand } from '../lib/websocket';
import { applyUpdate } from './session.reducer';

type Phase = 'idle' | 'pairing' | 'connecting' | 'ready' | 'disconnected' | 'ended';
type State = {
  phase: Phase;
  snapshot: SessionSnapshot | null;
  notice: string;
  busy: boolean;
  syncing: boolean;
};
type Session = State & {
  pair: (code: string) => Promise<boolean>;
  reconnect: () => Promise<void>;
  send: (command: ViewerCommand) => Promise<boolean>;
  end: () => Promise<void>;
  leave: () => void;
};
export const SessionContext = createContext<Session | null>(null);
const initial: State = { phase: 'idle', snapshot: null, notice: '', busy: false, syncing: false };

const friendly = (error: unknown) => {
  const code = error instanceof Error ? error.message : '';
  switch (code) {
    case 'PROVIDER_UNAVAILABLE':
      return 'The AI provider is unavailable or disabled.';
    case 'BACKPRESSURE':
      return 'The assistant is busy. Try again later.';
    case 'RATE_LIMITED':
      return 'Too many requests. Try again later.';
    case 'INVALID_STATE':
      return 'That action is not available in the current session.';
    case 'UNAUTHENTICATED':
      return 'Your session is no longer authenticated.';
    default:
      return 'The request could not be confirmed. Check the connection and session history before retrying.';
  }
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const current = useRef<State>(initial);
  const credential = useRef<PairSessionResponse | null>(null);
  const client = useRef<RealtimeClient | null>(null);
  const pairing = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const epoch = useRef(0);
  const syncTarget = useRef(0);
  const active = useRef(true);
  const patch = (change: Partial<State>) => {
    current.current = { ...current.current, ...change };
    if (active.current) setState(current.current);
  };
  const release = () => {
    epoch.current++;
    pairing.current?.abort();
    pairing.current = null;
    client.current?.close();
    client.current = null;
    credential.current = null;
    if (expiry.current !== null) clearTimeout(expiry.current);
    expiry.current = null;
    syncTarget.current = 0;
  };
  const finish = (notice: string, phase: Phase = 'ended') => {
    release();
    patch({ ...initial, phase, notice });
  };
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      release();
      current.current = initial;
    };
  }, []);

  const disconnected = (socket: RealtimeClient) => {
    if (client.current !== socket) return;
    socket.close();
    client.current = null;
    syncTarget.current = 0;
    patch({
      phase: 'disconnected',
      snapshot: null,
      busy: false,
      syncing: false,
      notice: 'Connection lost. Reconnect to restore the current session; nothing is replayed.',
    });
  };
  const synchronize = async (socket: RealtimeClient) => {
    if (client.current !== socket || current.current.syncing) return;
    patch({ syncing: true });
    try {
      // A broadcast may advance the target while a snapshot is in flight.
      // Retry boundedly, never roll back the visible revision or replay inputs.
      for (let attempt = 0; attempt < 3; attempt++) {
        const event = await socket.request({ type: 'session.sync' });
        if (client.current !== socket) return;
        if (
          event.type !== 'session.snapshot' ||
          event.snapshot.sessionId !== credential.current?.sessionId ||
          event.snapshot.expiresAt <= Date.now()
        )
          throw new Error('Invalid snapshot');
        if (
          event.snapshot.revision <
          Math.max(syncTarget.current, current.current.snapshot?.revision ?? 0)
        )
          continue;
        patch({ snapshot: event.snapshot, syncing: false });
        syncTarget.current = 0;
        return;
      }
      throw new Error('Stale snapshot');
    } catch {
      disconnected(socket);
    }
  };
  const receive = (socket: RealtimeClient, event: ServerEvent) => {
    if (client.current !== socket) return;
    if (event.type === 'session.ended') {
      finish('Session ended. Temporary content cleared.');
      return;
    }
    if (event.type === 'error') {
      patch({ notice: friendly(new Error(event.error.code)) });
      return;
    }
    if (!('revision' in event)) return;
    const snapshot = current.current.snapshot;
    if (!snapshot) {
      syncTarget.current = Math.max(syncTarget.current, event.revision);
      return;
    }
    if (current.current.syncing) {
      syncTarget.current = Math.max(syncTarget.current, event.revision);
      return;
    }
    const result = applyUpdate(snapshot, event);
    if (result.kind === 'gap') {
      syncTarget.current = event.revision;
      void synchronize(socket);
    } else if (result.kind === 'applied') patch({ snapshot: result.snapshot });
  };
  const connect = async () => {
    const issued = credential.current;
    if (!issued || issued.expiresAt <= Date.now()) {
      finish('Session expired.');
      return;
    }
    client.current?.close();
    const socket: RealtimeClient = new RealtimeClient(
      (event) => receive(socket, event),
      () => disconnected(socket),
    );
    client.current = socket;
    syncTarget.current = 0;
    patch({ phase: 'connecting', snapshot: null, notice: '', busy: false, syncing: false });
    try {
      const event = await socket.connect(issued.token);
      if (client.current !== socket) return;
      if (event.snapshot.sessionId !== issued.sessionId || event.snapshot.expiresAt <= Date.now()) {
        finish('Session unavailable.');
        return;
      }
      patch({ phase: 'ready', snapshot: event.snapshot });
      if (syncTarget.current > event.snapshot.revision) void synchronize(socket);
      else syncTarget.current = 0;
    } catch (error) {
      if (client.current !== socket) return;
      if (error instanceof Error && error.message === 'UNAUTHENTICATED')
        finish('Session expired or ended. Create a new session.');
      else disconnected(socket);
    }
  };
  const pair = async (code: string): Promise<boolean> => {
    if (current.current.phase !== 'idle' && current.current.phase !== 'ended') return false;
    release();
    const generation = epoch.current;
    const controller = new AbortController();
    pairing.current = controller;
    patch({ ...initial, phase: 'pairing' });
    try {
      const issued = await pairSession(code, controller.signal);
      if (generation !== epoch.current || !active.current) return false;
      credential.current = issued;
      expiry.current = setTimeout(
        () => finish('Session expired. Temporary content cleared.'),
        Math.max(0, issued.expiresAt - Date.now()),
      );
      await connect();
      return generation === epoch.current && credential.current !== null;
    } catch {
      if (generation === epoch.current)
        patch({
          ...initial,
          notice:
            'Unable to pair. Check the code and connection. If the code was redeemed, create a new session.',
        });
      return false;
    } finally {
      if (pairing.current === controller) pairing.current = null;
    }
  };
  const send = async (command: ViewerCommand): Promise<boolean> => {
    const socket = client.current;
    if (
      !socket?.ready ||
      current.current.phase !== 'ready' ||
      current.current.busy ||
      current.current.syncing
    )
      return false;
    patch({ busy: true, notice: '' });
    try {
      await socket.request(command);
      return client.current === socket;
    } catch (error) {
      if (client.current === socket) {
        patch({ notice: friendly(error) });
        void synchronize(socket);
      }
      return false;
    } finally {
      if (client.current === socket) patch({ busy: false });
    }
  };
  const end = async () => {
    if (await send({ type: 'session.end' })) finish('Session ended. Temporary content cleared.');
  };
  const value: Session = {
    ...state,
    pair,
    send,
    end,
    reconnect: async () => {
      if (current.current.phase === 'disconnected') await connect();
    },
    leave: () =>
      finish('Viewer disconnected locally. End capture in the extension if needed.', 'idle'),
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
