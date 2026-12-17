import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  SessionCreating,
  SessionCreationFailed,
  SessionDisconnected,
  SessionEndDialog,
  SessionEnded,
  SessionEnding,
  SessionHeader,
  SessionReady,
  SessionShareDialog,
} from '../../components/SessionReady';
import '@shadow-mind/ui/ask.css';
import '../../assets/session-ready.css';
import '../../assets/before-connection.css';
import '../../assets/styles.css';

// This .invalid URL cannot join a real session. Its QR encodes precisely the same URL.
const url = 'https://example.invalid/join/ui-fixture';
// Generated from V6.17's own QR encoder for this exact synthetic URL.
const matrix = [
  '0000111111101010101010111011111110000',
  '0000100000101110000001100010000010000',
  '0000101110100110111000010010111010000',
  '0000101110101011011111110010111010000',
  '0000101110100010000110010010111010000',
  '0000100000100010000011110010000010000',
  '0000111111101010101010101011111110000',
  '0000000000001010101001100000000000000',
  '0000101101110001101101100010010110000',
  '0000111000011110000011111011100010000',
  '0000101001110001100010000000001100000',
  '0000011110000010111010010011100010000',
  '0000000111101110000001000000011000000',
  '0000101000001111111110010010001110000',
  '0000000010110110101011110101001110000',
  '0000100101011011110010011100100100000',
  '0000111110100000000000100101110100000',
  '0000010111001011010101001001011100000',
  '0000100000101101100110100000101000000',
  '0000001101000110000011110101101000000',
  '0000011110101100110111101111111000000',
  '0000000000001101011001101000111110000',
  '0000111111101011110010111010110100000',
  '0000100000101000100010001000110100000',
  '0000101110100010001001101111101000000',
  '0000101110101101101110011000110010000',
  '0000101110101101111001111001001010000',
  '0000100000100011101110001011110100000',
  '0000111111101000111010111010000100000',
];
const qrPath = matrix
  .flatMap((row, y) =>
    [...row].flatMap((cell, x) => (cell === '1' ? [`M${x} ${y + 4}h1v1h-1z`] : [])),
  )
  .join('');
const invitation = {
  url,
  note: 'Local demo only. Remote joining requires the live backend.',
  qr: (
    <svg
      viewBox="0 0 37 37"
      role="img"
      aria-label="QR code for the synthetic invitation"
      shapeRendering="crispEdges"
    >
      <rect width="100%" height="100%" fill="white" />
      <path d={qrPath} fill="#141821" />
    </svg>
  ),
};

const states = [
  'ready',
  'creating',
  'failed',
  'disconnected',
  'reconnecting',
  'ending',
  'ended',
] as const;
type State = (typeof states)[number];

function Fixture() {
  const [state, setState] = useState<State>('ready');
  const [share, setShare] = useState(false);
  const [end, setEnd] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [action, setAction] = useState('');
  const [profile, setProfile] = useState<string | null>(null);
  const note = (value: string) => setAction(value);
  const status = {
    ready: 'Session active',
    creating: 'Creating…',
    failed: 'Failed',
    disconnected: 'Disconnected',
    reconnecting: 'Reconnecting…',
    ending: 'Session active',
    ended: 'Session active',
  } as const;
  const connection = {
    ready: 'Connected',
    creating: 'Not connected',
    failed: 'Not connected',
    disconnected: 'Disconnected',
    reconnecting: 'Reconnecting',
    ending: 'Connected',
    ended: 'Not connected',
  } as const;
  const activeInvitation = unavailable ? undefined : invitation;
  return (
    <>
      <main className="popup pre-session v617-session">
        <SessionHeader
          key={state}
          state={status[state]}
          lifecycle={
            state === 'ending' || state === 'ended' ? { label: 'Ready', tone: 'good' } : undefined
          }
          connectionNote="Simulated connection in this HTML preview."
          details={[
            ['Server', 'Available'],
            [
              'Session',
              state === 'creating' ? 'Creating' : state === 'failed' ? 'Not created' : 'Active',
            ],
            [state === 'ready' ? 'Extension' : 'Connection', connection[state]],
            ['Continuous capture', 'Off'],
          ]}
          onSettings={() => note('Settings')}
          onHistory={() => note('Session history')}
          onShare={() => note('Share session')}
          onShortcuts={() => note('Keyboard shortcuts')}
        />
        {state === 'ending' ? (
          <SessionEnding />
        ) : state === 'ended' ? (
          <SessionEnded
            profiles={[
              { id: 'software', name: 'Software development', starter: true },
              { id: 'interview', name: 'Interview preparation', starter: true },
              { id: 'meetings', name: 'Meetings & discussions', starter: true },
              { id: 'learning', name: 'Learning & education', starter: true },
              { id: 'presentations', name: 'Presentations & Q&A', starter: true },
            ]}
            profileId={profile}
            onProfile={setProfile}
            onCreate={() => setState('creating')}
            onManageProfiles={() => note('Manage profiles')}
            onCompanion={() => note('Open Web Companion')}
            disabled={false}
          />
        ) : state === 'creating' || state === 'reconnecting' ? (
          <SessionCreating
            reconnecting={state === 'reconnecting'}
            onCancel={() => setState(state === 'reconnecting' ? 'disconnected' : 'ready')}
            onEnd={() => setEnd(true)}
          />
        ) : state === 'failed' ? (
          <SessionCreationFailed
            busy={false}
            notice=""
            onRetry={() => setState('creating')}
            onSupport={() => note('Troubleshooting')}
          />
        ) : state === 'disconnected' ? (
          <SessionDisconnected
            busy={false}
            onReconnect={() => setState('reconnecting')}
            onSupport={() => note('Troubleshooting')}
            onEnd={() => setEnd(true)}
          />
        ) : (
          <SessionReady
            invitation={activeInvitation}
            captureStatus="Audio off · Video off"
            busy={false}
            onOverlay={() => note('Open overlay')}
            onWeb={() => note('Open Web Companion')}
            onContinue={() => note('Continue in popup')}
            onEnd={() => setEnd(true)}
          />
        )}
      </main>
      <section aria-label="Fixture controls" style={{ padding: 12 }}>
        <p>Isolated UI fixture — no backend, no live session.</p>
        {states.map((value) => (
          <button key={value} type="button" onClick={() => setState(value)}>
            {value}
          </button>
        ))}
        <button type="button" onClick={() => setShare(true)}>
          Show share dialog
        </button>
        <button type="button" onClick={() => setUnavailable((value) => !value)}>
          Toggle unavailable invitation
        </button>
        <output aria-live="polite">{action}</output>
      </section>
      {share && (
        <SessionShareDialog invitation={activeInvitation} onClose={() => setShare(false)} />
      )}
      {end && (
        <SessionEndDialog
          onCancel={() => setEnd(false)}
          onConfirm={() => {
            setEnd(false);
            note('End session confirmed');
          }}
        />
      )}
    </>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Fixture />);
