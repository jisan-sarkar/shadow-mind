import { createContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LIMITS } from '@shadow-mind/shared';
import type { SessionSnapshot, ServerEvent, ViewerSessionResponse } from '@shadow-mind/shared';
import type { CoachingRound, PracticeTrack, LiveSnapshot } from '@shadow-mind/shared';
import { createPracticeSession, pairSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import type { ViewerCommand } from '../lib/websocket';
import { applyUpdate } from './session.reducer';

type Phase = 'idle' | 'pairing' | 'connecting' | 'ready' | 'disconnected' | 'ended';
type Mode = 'paired' | 'practice' | 'coach' | 'live';
type PracticeDraft = { track: PracticeTrack; answers: string[]; step: number };
type State = {
  mode: Mode | null;
  practiceDraft: PracticeDraft | null;
  coachTrack: PracticeTrack | null;
  coachRound: CoachingRound | null;
  coachDraft: { key: string; text: string } | null;
  phase: Phase;
  snapshot: SessionSnapshot | null;
  live: LiveSnapshot | null;
  notice: string;
  busy: boolean;
  syncing: boolean;
};
type Session = State & {
  pair: (code: string) => Promise<boolean>;
  pairLive: (code: string) => Promise<boolean>;
  startPractice: (track: PracticeTrack) => Promise<boolean>;
  startCoach: (track: PracticeTrack) => Promise<boolean>;
  updateCoachDraft: (draft: NonNullable<State['coachDraft']>) => void;
  updatePracticeDraft: (draft: PracticeDraft) => void;
  reconnect: () => Promise<void>;
  send: (command: ViewerCommand) => Promise<boolean>;
  end: () => Promise<void>;
  leave: () => void;
};
export const SessionContext = createContext<Session | null>(null);
const initial: State = {
  mode: null,
  practiceDraft: null,
  coachTrack: null,
  coachRound: null,
  coachDraft: null,
  phase: 'idle',
  snapshot: null,
  live: null,
  notice: '',
  busy: false,
  syncing: false,
};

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
  const credential = useRef<ViewerSessionResponse | null>(null);
  const client = useRef<RealtimeClient | null>(null);
  const pairing = useRef<AbortController | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttempts = useRef(0);
  const epoch = useRef(0);
  const syncTarget = useRef(0);
  const coachStarted = useRef(false);
  const active = useRef(true);
  const patch = (change: Partial<State>) => {
    current.current = { ...current.current, ...change };
    if (active.current) setState(current.current);
  };
  const clearReconnect = () => {
    if (reconnectTimer.current !== null) clearTimeout(reconnectTimer.current);
    reconnectTimer.current = null;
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
    clearReconnect();
    reconnectAttempts.current = 0;
    syncTarget.current = 0;
    coachStarted.current = false;
  };
  const finish = (notice: string, phase: Phase = 'ended') => {
    release();
    patch({ ...initial, phase, notice });
  };
  useEffect(() => {
    active.current = true;
    const pageHidden = () => finish('Viewer closed. Pair again to open a session.');
    window.addEventListener('pagehide', pageHidden);
    return () => {
      window.removeEventListener('pagehide', pageHidden);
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
      live: null,
      coachRound: null,
      busy: false,
      syncing: false,
      notice:
        current.current.mode === 'live'
          ? 'Connection lost. Retrying the live viewer connection.'
          : 'Connection lost. Reconnect to restore the current session.',
    });
    const delay = LIMITS.reconnectDelaysMs[reconnectAttempts.current];
    if (
      current.current.mode !== 'live' ||
      delay === undefined ||
      !credential.current ||
      Date.now() + delay >= credential.current.expiresAt
    ) {
      if (current.current.mode === 'live')
        patch({ notice: 'Connection lost. Reconnect to restore the current session.' });
      return;
    }
    clearReconnect();
    reconnectTimer.current = setTimeout(() => {
      reconnectTimer.current = null;
      if (current.current.phase !== 'disconnected') return;
      reconnectAttempts.current++;
      void connect();
    }, delay);
  };
  const updateRound = (round: CoachingRound) => {
    if (round.track !== current.current.coachTrack) return;
    if (!current.current.coachRound || round.revision >= current.current.coachRound.revision)
      patch({ coachRound: round });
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
    if (event.type === 'coach.snapshot') {
      updateRound(event.round);
      return;
    }
    if (event.type === 'live.snapshot') {
      if (
        current.current.mode === 'live' &&
        event.live.revision >= (current.current.live?.revision ?? 0)
      )
        patch({ live: event.live });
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
    clearReconnect();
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
      if (current.current.mode === 'live') {
        const reply = await socket.request({ type: 'live.sync' });
        if (client.current !== socket) return;
        if (reply.type !== 'live.snapshot') throw new Error('Invalid live session');
        receive(socket, reply);
      } else if (current.current.mode === 'paired') {
        const reply = await socket.request({ type: 'viewer.ready' });
        if (client.current !== socket) return;
        if (reply.type !== 'ack') throw new Error('Invalid viewer session');
      }
      const track = current.current.coachTrack;
      if (track) {
        const reply = await socket.request({
          type: 'coach.action',
          action: coachStarted.current ? { kind: 'sync' } : { kind: 'start', track },
        });
        if (client.current !== socket) return;
        if (reply.type !== 'coach.snapshot' || reply.round.track !== track)
          throw new Error('Invalid round');
        coachStarted.current = true;
        updateRound(reply.round);
      }
      reconnectAttempts.current = 0;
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
  const open = async (
    mode: Mode,
    issue: (signal: AbortSignal) => Promise<ViewerSessionResponse>,
    unavailable: string,
    practiceDraft: PracticeDraft | null = null,
    coachTrack: PracticeTrack | null = null,
  ): Promise<boolean> => {
    if (current.current.phase !== 'idle' && current.current.phase !== 'ended') return false;
    release();
    const generation = epoch.current;
    const controller = new AbortController();
    pairing.current = controller;
    patch({ ...initial, mode, practiceDraft, coachTrack, phase: 'pairing' });
    try {
      const issued = await issue(controller.signal);
      if (generation !== epoch.current || !active.current) return false;
      credential.current = issued;
      expiry.current = setTimeout(
        () => finish('Session expired. Temporary content cleared.'),
        Math.max(0, issued.expiresAt - Date.now()),
      );
      await connect();
      return generation === epoch.current && credential.current !== null;
    } catch (error) {
      if (generation === epoch.current)
        patch({
          ...initial,
          notice:
            error instanceof Error && error.message === 'Too many attempts. Try again later.'
              ? error.message
              : unavailable,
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
      const response = await socket.request(command);
      if (client.current === socket && response.type === 'coach.snapshot')
        updateRound(response.round);
      return client.current === socket;
    } catch (error) {
      if (client.current === socket) {
        patch({ notice: friendly(error) });
        if (command.type === 'coach.action') {
          try {
            const reply = await socket.request({ type: 'coach.action', action: { kind: 'sync' } });
            if (client.current === socket && reply.type === 'coach.snapshot')
              updateRound(reply.round);
          } catch {
            disconnected(socket);
          }
        } else void synchronize(socket);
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
    pair: (code) =>
      open(
        'paired',
        (signal) => pairSession(code, signal),
        'Unable to pair. Check the code and connection. If the code was redeemed, create a new session.',
      ),
    pairLive: (code) =>
      open(
        'live',
        (signal) => pairSession(code, signal),
        'Unable to pair Live Answers. Check the extension pairing code and connection.',
      ),
    startPractice: (track) =>
      open(
        'practice',
        createPracticeSession,
        'Unable to start practice. Check the local connection.',
        { track, answers: ['', '', ''], step: 0 },
      ),
    startCoach: (track) =>
      open(
        'coach',
        createPracticeSession,
        'Unable to start coaching. Check the local connection.',
        null,
        track,
      ),
    updateCoachDraft: (coachDraft) => {
      if (current.current.mode === 'coach') patch({ coachDraft });
    },
    updatePracticeDraft: (draft) => {
      if (current.current.mode === 'practice') patch({ practiceDraft: draft });
    },
    send,
    end,
    reconnect: async () => {
      if (current.current.phase === 'disconnected') await connect();
    },
    leave: () =>
      finish(
        current.current.mode === 'practice' || current.current.mode === 'coach'
          ? 'Interview closed. Drafts cleared from this browser.'
          : 'Viewer disconnected locally. End capture in the extension if needed.',
        'idle',
      ),
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
