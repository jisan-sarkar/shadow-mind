import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AskComposer, ConversationFeed } from '@shadow-mind/ui';
import RecentAnswers from '../../components/RecentAnswers';
import {
  CaptureTile,
  ConnectedFooter,
  ConnectedHeader,
  ConnectedIcon,
  ConnectedMode,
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
const drafts = {
  empty: '',
  typed: 'Explain the trade-offs of a distributed cache.',
  multiline: 'Compare cache strategies.\nInclude invalidation and consistency.',
  paused: '',
  transcript: '',
};
const states = ['empty', 'typed', 'multiline', 'paused', 'transcript'] as const;
type State = (typeof states)[number];
function Fixture() {
  const [state, setState] = useState<State>('empty');
  const [mode, setMode] = useState<'automatic' | 'on-demand'>('automatic');
  const [action, setAction] = useState('');
  const [allowed, setAllowed] = useState(false);
  const share = useRef<HTMLButtonElement>(null);
  const paused = state === 'paused';
  const status = { ...initialStatus(true), analysisAllowed: allowed };
  const readingArea = (
    <ConversationFeed id="fixture-session">
      <RecentAnswers live={null} />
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
        question=""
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
                      state={'off'}
                      paused={paused}
                      disabled={false}
                      onToggle={() => setAction('Audio authorization')}
                    />
                  </div>
                  <div className="input-control">
                    <CaptureTile
                      input="video"
                      state={'off'}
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
          </div>
          <div id="popup-ask-panel">
            <AskComposer
              key={state}
              compact
              live={null}
              disabled={paused}
              initialDraft={drafts[state]}
              request={async () => {
                throw new Error('Isolated fixture: provider requests are unavailable.');
              }}
            />
          </div>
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
              setMode('automatic');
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
