import { useLocation, useSearchParams } from 'react-router-dom';
import { KnowledgeSettings } from '@shadow-mind/ui';
import type { KnowledgeView } from '@shadow-mind/ui';
import { contextRequest } from '../lib/history';

const tabs = [
  ['profiles', 'Profiles'],
  ['documents', 'Documents'],
  ['instructions', 'Instructions'],
] as const;

export default function ContextPage() {
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const view: KnowledgeView = tabs.find(([key]) => key === params.get('view'))?.[0] ?? 'profiles';
  return (
    <main id="main-content" tabIndex={-1} className="history-shell management-shell context-page">
      <header className="history-header">
        <h1>Context</h1>
      </header>
      <div className="section-tabs" role="group" aria-label="Context sections">
        {tabs.map(([key, name]) => (
          <button
            key={key}
            type="button"
            aria-pressed={view === key}
            onClick={() => setParams({ view: key })}
          >
            {name}
          </button>
        ))}
      </div>
      <KnowledgeSettings
        view={view}
        requestKnowledge={contextRequest}
        accessTicket={hash}
        autoLoad
      />
    </main>
  );
}
