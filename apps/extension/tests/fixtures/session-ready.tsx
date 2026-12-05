import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  SessionCreating,
  SessionCreationFailed,
  SessionHeader,
  SessionReady,
  SessionShareDialog,
} from '../../components/SessionReady';
import '../../assets/styles.css';
import '../../assets/before-connection.css';
import '../../assets/session-ready.css';

// This .invalid URL cannot join a real session. Its QR encodes precisely the same URL.
const url = 'https://example.invalid/join/ui-fixture';
const matrix = [
  '0000111111100100001010111011111110000',
  '0000100000101101101100001010000010000',
  '0000101110100111001110100010111010000',
  '0000101110101101011111110010111010000',
  '0000101110100010101011111010111010000',
  '0000100000101010010101000010000010000',
  '0000111111101010101010101011111110000',
  '0000000000000000100100001000000000000',
  '0000111110111110111011010101010100000',
  '0000101010011100000011111011100010000',
  '0000000111101101101111101101100000000',
  '0000001100010111001100100101010100000',
  '0000101010100101000001000000011000000',
  '0000110111010010110011111111100010000',
  '0000111001101100011101000011111000000',
  '0000011010011000110010011100100100000',
  '0000111010101100101101001000011000000',
  '0000101101000010000011111111101010000',
  '0000100100110011100110100000101000000',
  '0000101000011001001110011000000100000',
  '0000101101111001000001011111101110000',
  '0000000000001000111001101000111110000',
  '0000111111101110011111011010111000000',
  '0000100000100100110100111000100010000',
  '0000101110101110101001101111101000000',
  '0000101110101100000011110101011110000',
  '0000101110101011100111001111111100000',
  '0000100000101101001110001011110100000',
  '0000111111101001000111010111101000000',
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
      <rect width="37" height="37" fill="white" />
      <path d={qrPath} fill="#141821" />
    </svg>
  ),
};

function Fixture() {
  const [state, setState] = useState('ready');
  const [share, setShare] = useState(false);
  const [action, setAction] = useState('');
  const note = (value: string) => setAction(value);
  return (
    <>
      <main className="popup pre-session v617-session">
        <SessionHeader
          state={
            state === 'creating' ? 'Creating…' : state === 'failed' ? 'Failed' : 'Session active'
          }
          details={[
            ['Server', 'Available'],
            [
              'Session',
              state === 'creating' ? 'Creating' : state === 'failed' ? 'Not created' : 'Active',
            ],
            ['Extension', state === 'ready' ? 'Connected' : 'Not connected'],
            ['Continuous capture', 'Off'],
          ]}
          onSettings={() => note('Settings')}
          onHistory={() => note('Session history')}
          onSupport={() => note('Troubleshooting')}
        />
        {state === 'creating' ? (
          <SessionCreating onCancel={() => setState('ready')} />
        ) : state === 'failed' ? (
          <SessionCreationFailed
            busy={false}
            notice=""
            onRetry={() => setState('creating')}
            onSupport={() => note('Troubleshooting')}
          />
        ) : (
          <SessionReady
            invitation={invitation}
            captureStatus="Audio off · Video off"
            busy={false}
            onOverlay={() => note('Open overlay')}
            onWeb={() => note('Open Web Companion')}
            onContinue={() => note('Continue in popup')}
            onEnd={() => note('End session')}
          />
        )}
      </main>
      <section aria-label="Fixture controls" style={{ padding: 12 }}>
        <p>Isolated UI fixture — no backend, no live session.</p>
        {['ready', 'creating', 'failed'].map((value) => (
          <button key={value} type="button" onClick={() => setState(value)}>
            {value}
          </button>
        ))}
        <button type="button" onClick={() => setShare(true)}>
          Show share dialog
        </button>
        <output aria-live="polite">{action}</output>
      </section>
      {share && <SessionShareDialog invitation={invitation} onClose={() => setShare(false)} />}
    </>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Fixture />);
