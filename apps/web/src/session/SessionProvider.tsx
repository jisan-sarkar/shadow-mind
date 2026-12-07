import { createContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  applyLiveDelta,
  LIMITS,
  readAppearance,
  askFailure,
  answerPreferencesKey,
  answerPreferencesSchema,
} from '@shadow-mind/shared';
import type {
  AnswerPreferences,
  AskAction,
  CaptureState,
  LiveSnapshot,
  LiveControls,
  LiveControlAction,
  ServerEvent,
  SessionSnapshot,
  ViewerSessionResponse,
} from '@shadow-mind/shared';
import { endSession, pairSession } from '../lib/api';
import { saveWebAppearance } from '../lib/storage';
import { RealtimeClient } from '../lib/websocket';

type State = {
  phase: 'unpaired' | 'connecting' | 'connected' | 'reconnecting';
  capture: CaptureState | null;
  live: LiveSnapshot | null;
  controls: LiveControls | null;
  notice: string;
  ending: boolean;
  updating: boolean;
  invited: boolean;
};
const initial: State = {
  phase: 'unpaired',
  capture: null,
  live: null,
  controls: null,
  notice: '',
  ending: false,
  updating: false,
  invited: false,
};
export const SessionContext = createContext<
  | (State & {
      pair: (code: string) => Promise<void>;
      disconnect: () => Promise<void>;
      leave: () => void;
      setControl: (action: LiveControlAction) => Promise<void>;
      setProfile: (text: string | null) => Promise<void>;
      setPreferences: (preferences: AnswerPreferences) => Promise<void>;
      ask: (action: AskAction) => Promise<{ analysisId?: string; text?: string }>;
    })
  | null
>(null);

const freshCode = 'Open a new session link from the extension.';
const cleanupUnconfirmed =
  'This viewer was closed. To confirm the session is cleared, choose End Session in the extension.';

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
    const onHide = () => finish('Viewer closed. Open an active session link to reconnect.');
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
    if (current.current.ending) return;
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
    patch({ phase: 'reconnecting', capture: null, updating: false, notice: '' });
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
    } else if (event.type === 'live.controls') {
      if (event.controls.revision > (current.current.controls?.revision ?? -1))
        patch({ controls: event.controls });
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
      if (auth.controls) patch({ controls: auth.controls });
      const event = await socket.request({ type: 'live.sync' });
      if (client.current !== socket) return;
      if (event.type !== 'live.snapshot') throw new Error('Invalid live session');
      applyLive(event.live);
      attempts.current = 0;
      patch({ phase: 'connected', notice: '' });
      if (!current.current.invited && !current.current.controls?.answerPreferences) {
        try {
          const preferences = answerPreferencesSchema.safeParse(
            JSON.parse(localStorage.getItem(answerPreferencesKey) ?? 'null'),
          );
          if (preferences.success)
            await socket.request({
              type: 'live.controls',
              action: { type: 'answer-preferences', preferences: preferences.data },
            });
        } catch {
          /* Existing session defaults remain usable. */
        }
      }
    } catch (error) {
      if (client.current !== socket) return;
      if (error instanceof Error && error.message === 'UNAUTHENTICATED')
        finish(`Session unavailable. ${freshCode}`);
      else lost(socket);
    }
  }

  async function pair(code: string, handoff: boolean | 'invitation' = false) {
    if (current.current.phase !== 'unpaired') return;
    const controller = new AbortController();
    pairing.current = controller;
    patch({ phase: 'connecting', notice: '', invited: handoff === 'invitation' });
    try {
      const issued = await pairSession(code, controller.signal, handoff);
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
            ? handoff === 'invitation'
              ? 'This session link is unavailable. Ask the host for an active session link.'
              : 'This session link is unavailable. Open a new session link from the extension.'
            : 'Unable to connect. Check your connection and try again.',
      );
    } finally {
      if (pairing.current === controller) pairing.current = null;
    }
  }

  useEffect(() => {
    let attempt: ReturnType<typeof setTimeout> | undefined;
    const openHandoff = () => {
      clearTimeout(attempt);
      attempt = setTimeout(() => {
        const fragment = new URLSearchParams(location.hash.slice(1));
        const code = fragment.get('handoff');
        const invitation = fragment.get('join');
        const appearance = fragment.get('appearance');
        if (!code && !invitation && !appearance) return;
        fragment.delete('handoff');
        fragment.delete('join');
        fragment.delete('appearance');
        history.replaceState(
          history.state,
          '',
          location.pathname + location.search + (fragment.size ? '#' + fragment.toString() : ''),
        );
        if (appearance) {
          const [theme, answerSize] = appearance.split(',');
          try {
            saveWebAppearance(readAppearance({ theme, answerSize }));
          } catch {
            /* Pairing still works when browser storage is unavailable. */
          }
        }
        if (invitation) {
          if (current.current.phase !== 'unpaired') finish();
          void pair(invitation, 'invitation');
        } else if (code) void pair(code, true);
      }, 0);
    };
    openHandoff();
    window.addEventListener('hashchange', openHandoff);
    return () => {
      clearTimeout(attempt);
      window.removeEventListener('hashchange', openHandoff);
    };
  }, []);

  async function updateSession(command: Parameters<RealtimeClient['request']>[0]) {
    const socket = client.current;
    if (
      !socket?.ready ||
      current.current.phase !== 'connected' ||
      current.current.ending ||
      current.current.updating
    )
      throw new Error('Session unavailable.');
    patch({ updating: true });
    try {
      await socket.request(command);
      if (client.current === socket) patch({ notice: '' });
    } catch (error) {
      if (client.current === socket) patch({ notice: 'Could not update the session. Try again.' });
      throw error;
    } finally {
      if (client.current === socket) patch({ updating: false });
    }
  }

  async function ask(action: AskAction) {
    const socket = client.current;
    if (!socket?.ready || current.current.ending)
      throw new Error('Reconnect to your session first.');
    try {
      const reply = await socket.request({ type: 'ask.action', action });
      if (reply.type === 'ask.transcript') return { text: reply.text };
      if (reply.type === 'ack' && reply.analysisId) return { analysisId: reply.analysisId };
      return {};
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      throw new Error(/^[A-Z_]+$/.test(message) ? askFailure(message) : message || askFailure(''));
    }
  }

  async function setPreferences(preferences: AnswerPreferences) {
    await updateSession({
      type: 'live.controls',
      action: { type: 'answer-preferences', preferences },
    });
    try {
      localStorage.setItem(answerPreferencesKey, JSON.stringify(preferences));
    } catch {
      /* unavailable */
    }
  }

  async function disconnect() {
    if (current.current.ending) return;
    if (current.current.invited) {
      finish('You left the session on this device.');
      return;
    }
    const socket = client.current;
    const issued = credential.current;
    if (!issued) {
      finish();
      return;
    }
    clearTimeout(retryTimer.current);
    patch({ ending: true, notice: '' });
    try {
      if (socket?.ready) {
        try {
          await socket.request({ type: 'session.end' });
          if (credential.current === issued) finish('Session ended.');
          return;
        } catch {
          if (credential.current !== issued) return;
        }
      }
      await endSession(issued.token);
      if (credential.current === issued) finish('Session ended.');
    } catch {
      if (credential.current === issued) finish(cleanupUnconfirmed);
    }
  }

  return (
    <SessionContext.Provider
      value={{
        ...state,
        pair,
        disconnect,
        leave: () => finish('You left the session on this device.'),
        ask,
        setPreferences,
        setControl: (action) => updateSession({ type: 'live.controls', action }),
        setProfile: (text) => updateSession({ type: 'profile.set', text }),
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}
