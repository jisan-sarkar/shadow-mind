import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConversationFeed } from '@shadow-mind/ui';
import {
  CaptureTile,
  ConnectedEmptyFeed,
  ConnectedFooter,
  ConnectedHeader,
  ConnectedIcon,
  ConnectedMode,
  ManualCaptureStrip,
  MasterTile,
} from '../../components/ConnectedPopup';
import { AnalysisTools } from '../../components/AnalysisTools';
import { initialStatus } from '../../session/session-state';
import '@shadow-mind/ui/ask.css';
import '../../assets/connected-popup.css';
import '../../assets/session-ready.css';
import '../../assets/before-connection.css';
import '../../assets/styles.css';

// UI-only fixture. No session, capture, networking, or permission APIs are invoked.
const questionText = 'How would you explain the trade-offs of a distributed cache?';
const states = [
  'off',
  'audio',
  'video',
  'both',
  'paused',
  'on-demand',
  'detected',
  'manual-audio',
  'manual-captions',
  'manual-selection',
  'manual-frame',
  'manual-paused',
] as const;
type State = (typeof states)[number];
function Fixture() {
  const [state, setState] = useState<State>('off');
  const [mode, setMode] = useState<'automatic' | 'on-demand'>('automatic');
  const [action, setAction] = useState('');
  const [allowed, setAllowed] = useState(false);
  const share = useRef<HTMLButtonElement>(null);
  const manual = state.startsWith('manual-');
  const paused = state === 'paused' || state === 'manual-paused';
  const status = { ...initialStatus(true), analysisAllowed: allowed };
  const readingArea = (
    <ConversationFeed id="fixture-session">
      <section className="recent-answers" aria-label="Recent answers">
        <div className="row" />
        <div className="recent-scroll">
          <ConnectedEmptyFeed />
        </div>
      </section>
    </ConversationFeed>
  );
  const toolbarTail = (
    <>
      {paused && (
        <p className="b04-paused" role="status">
          <ConnectedIcon name="pause" /> Session paused · Capture suspended
        </p>
      )}
      <ConnectedMode
        mode={mode}
        question={state === 'detected' ? questionText : ''}
        disabled={paused}
        generating={false}
        onMode={async (value) => setMode(value)}
        onGenerate={async () => setAction('Generate')}
        onOverlay={() => setAction('In-Tab Overlay')}
        onCompanion={() => setAction('Web Companion')}
        onOptions={() => setAction('Session options')}
        overlayVisible={false}
      />
    </>
  );
  return (
    <>
      <main className="popup connected-popup b04-popup">
        <ConnectedHeader
          shareButton={share}
          onShare={() => setAction('Share session')}
          onSettings={() => setAction('Settings')}
          onHistory={() => setAction('Session history')}
          onQuickCommands={() => setAction('Quick commands')}
          onSupport={() => setAction('Troubleshooting')}
          onAbout={() => setAction('About & Help')}
        />
        <section className="stack live-popup">
          <div className="live-toolbar">
            {manual ? (
              <ManualCaptureStrip
                source={
                  state === 'manual-captions'
                    ? 'captions'
                    : state === 'manual-selection'
                      ? 'selection'
                      : state === 'manual-frame'
                        ? 'frame'
                        : 'tab_audio'
                }
                active={!paused}
                paused={paused}
                time="00:00"
                levels={Array.from({ length: 30 }, (_, index) => (5 + ((index * 7) % 16) - 3) / 28)}
                disabled={false}
                onToggle={() => setAction(paused ? 'Resume authorization' : 'Pause')}
              />
            ) : (
              <AnalysisTools
                status={status}
                busy={paused}
                compact
                run={async (command) => {
                  setAction(command.type);
                  if (command.type === 'allow-analysis') setAllowed(true);
                  return undefined;
                }}
                captureControls={
                  <>
                    <div className="input-control">
                      <CaptureTile
                        input="audio"
                        state={state === 'audio' || state === 'both' ? 'active' : 'off'}
                        paused={paused}
                        disabled={false}
                        onToggle={() => setAction('Audio authorization')}
                      />
                    </div>
                    <div className="input-control">
                      <CaptureTile
                        input="video"
                        state={state === 'video' || state === 'both' ? 'active' : 'off'}
                        paused={paused}
                        disabled={false}
                        onToggle={() => setAction('Video authorization')}
                      />
                    </div>
                  </>
                }
                masterControl={
                  <MasterTile
                    paused={paused}
                    disabled={false}
                    onToggle={() => setAction(paused ? 'Resume authorization' : 'Pause')}
                  />
                }
                afterCapture={toolbarTail}
                readingArea={readingArea}
              />
            )}
            {manual && toolbarTail}
          </div>
          {manual && readingArea}
          {/* This isolated Batch 04 fixture reserves the approved idle composer
              allocation. The actual composer remains a separate Batch 05 gate.
              The retained secondary-input row already occupies 30px plus a 6px gap.
              The normal connected fixture also reserves the reference's 2px
              additional bottom allocation (314px reading area at 420px). */}
          <div
            aria-hidden="true"
            style={{ flex: 'none', height: manual ? 77 : 49 }}
            data-fixture-composer-reservation
          />
          <ConnectedFooter profile="General assistance" onEnd={() => setAction('End session')} />
        </section>
      </main>
      <section aria-label="Fixture controls">
        {states.map((value) => (
          <button
            type="button"
            key={value}
            onClick={() => {
              setState(value);
              setMode(value === 'on-demand' || value === 'detected' ? 'on-demand' : 'automatic');
            }}
          >
            {value}
          </button>
        ))}
        <output>{action}</output>
      </section>
    </>
  );
}
const root = document.getElementById('root');
if (root) createRoot(root).render(<Fixture />);
