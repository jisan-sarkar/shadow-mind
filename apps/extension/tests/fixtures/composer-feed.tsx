import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AskComposer, ConversationFeed } from '@shadow-mind/ui';
import RecentAnswers from '../../components/RecentAnswers';
import '@shadow-mind/ui/ask.css';
import '../../assets/connected-popup.css';
import '../../assets/session-ready.css';
import '../../assets/before-connection.css';
import '../../assets/styles.css';

// Diagnostic baseline using the real extension UI, not a simulated live session.
// No provider requests or successful analysis responses are fabricated.
const drafts = {
  empty: '',
  typed: 'Explain the trade-offs of a distributed cache.',
  multiline: 'Compare cache strategies.\nInclude invalidation and consistency.',
  paused: '',
};

type State = keyof typeof drafts;
function Fixture() {
  const [state, setState] = useState<State>('empty');
  return (
    <>
      <main className="popup connected-popup b04-popup">
        <section className="stack live-popup">
          <ConversationFeed id="fixture-feed">
            <RecentAnswers live={null} />
          </ConversationFeed>
          <div id="popup-ask-panel">
            <AskComposer
              key={state}
              compact
              live={null}
              disabled={state === 'paused'}
              initialDraft={drafts[state]}
              request={async () => {
                throw new Error('Isolated fixture: provider requests are unavailable.');
              }}
            />
          </div>
        </section>
      </main>
      <section aria-label="Fixture controls">
        {(Object.keys(drafts) as State[]).map((value) => (
          <button type="button" key={value} onClick={() => setState(value)}>
            {value}
          </button>
        ))}
      </section>
    </>
  );
}
const root = document.getElementById('root');
if (root) createRoot(root).render(<Fixture />);
