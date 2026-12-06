import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AskComposer, ConversationFeed } from '@shadow-mind/ui';
import type { LiveSnapshot } from '@shadow-mind/shared';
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
  completed: '',
  streaming: '',
  interrupted: '',
  failed: '',
  'mixed-transcript': '',
};
const states = Object.keys(drafts) as (keyof typeof drafts)[];
type State = keyof typeof drafts;
const question = 'What are the trade-offs of a distributed cache?';
const answer = [
  'Caching reduces latency and repeated computation.',
  '## Example in JavaScript',
  '\x60\x60\x60javascript\nconst cache = new Map();\ncache.set("key", result);\n\x60\x60\x60',
  '## Trade-offs\n- Freshness and invalidation\n- Memory usage',
  '| Factor | Effect |\n| --- | --- |\n| Reads | Faster |\n| Storage | Higher |',
].join('\n\n');
function Fixture() {
  const [state, setState] = useState<State>('empty');
  const [mode, setMode] = useState<'automatic' | 'on-demand'>('automatic');
  const [action, setAction] = useState('');
  const [allowed, setAllowed] = useState(false);
  const [retryQuestion, setRetryQuestion] = useState<{ text: string }>();
  const share = useRef<HTMLButtonElement>(null);
  const paused = state === 'paused';
  const status = { ...initialStatus(true), analysisAllowed: allowed };
  const cardStatus = state === 'interrupted' ? 'cancelled' : state;
  const live: LiveSnapshot | null =
    cardStatus === 'completed' ||
    cardStatus === 'streaming' ||
    cardStatus === 'cancelled' ||
    cardStatus === 'failed'
      ? {
          revision: 1,
          armed: true,
          notice: null,
          cards: [
            {
              id: 'fixture-answer',
              question,
              text:
                cardStatus === 'failed'
                  ? ''
                  : cardStatus === 'completed'
                    ? answer
                    : 'Caching reduces latency.',
              status: cardStatus,
              source: 'ask',
              createdAt: Date.UTC(2026, 0, 1, 10, 42),
            },
          ],
        }
      : state === 'mixed-transcript'
        ? {
            revision: 1,
            armed: true,
            notice: null,
            cards: [],
            conversation: {
              entries: [
                {
                  id: 'fixture-caption',
                  text: question,
                  source: 'caption',
                  speaker: 'unknown',
                  final: true,
                  timestamp: Date.UTC(2026, 0, 1, 10, 42),
                },
                {
                  id: 'fixture-audio',
                  text: 'What are the trade-offs?',
                  source: 'remote_audio',
                  speaker: 'unknown',
                  final: true,
                  timestamp: Date.UTC(2026, 0, 1, 10, 43),
                },
                {
                  id: 'fixture-voice',
                  text: 'Can you provide an example?',
                  source: 'voice',
                  speaker: 'you',
                  final: true,
                  timestamp: Date.UTC(2026, 0, 1, 10, 44),
                },
              ],
            },
          }
        : null;
  const request = async () => {
    throw new Error('Isolated fixture: provider requests are unavailable.');
  };
  const readingArea = (
    <ConversationFeed
      key={state}
      id="fixture-session"
      popupStyle
      answerCount={live?.cards.length ?? 0}
      latestAnswerId={live?.cards.slice().sort((a, b) => b.createdAt - a.createdAt)[0]?.id}
      paused={paused}
      conversation={live?.conversation}
    >
      <RecentAnswers
        live={live}
        request={request}
        disabled={paused}
        onRetry={(text) => setRetryQuestion({ text })}
      />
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
              popupStyle
              live={live}
              retryQuestion={retryQuestion}
              disabled={paused}
              initialDraft={drafts[state]}
              request={request}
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
              setRetryQuestion(undefined);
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
