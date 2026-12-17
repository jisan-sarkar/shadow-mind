import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { KnowledgeCatalog } from '@shadow-mind/shared';
import {
  BeforeConnection,
  type ProfilePresentation,
  type Readiness,
} from '../../components/BeforeConnection';
import '../../assets/session-ready.css';
import '../../assets/before-connection.css';
import '@shadow-mind/ui/ask.css';
import '../../assets/styles.css';

// These reference-only profiles never enter production storage or session commands.
const starterNames = {
  software: 'Software development',
  interview: 'Interview preparation',
  meetings: 'Meetings & discussions',
  learning: 'Learning & education',
  presentations: 'Presentations & Q&A',
};
const presentation: Record<string, ProfilePresentation> = {
  software: {
    icon: 'software',
    description: 'Coding, debugging and technical discussions.',
    starter: true,
  },
  interview: {
    icon: 'interview',
    description: 'Practice technical and behavioral questions.',
    starter: true,
  },
  meetings: {
    icon: 'meetings',
    description: 'Clarifications, decisions and discussion context.',
    starter: true,
  },
  learning: {
    icon: 'learning',
    description: 'Understand concepts with clear explanations.',
    starter: true,
  },
  presentations: {
    icon: 'presentations',
    description: 'Prepare clear, structured responses.',
    starter: true,
  },
  'custom-fixture': {
    icon: 'folder',
    description: 'Synthetic custom context.',
  },
};
const starterProfiles = Object.entries(starterNames).map(([id, name]) => ({
  id,
  name,
  revision: 1,
  retrieval: true,
}));
const states: Readiness[] = ['ready', 'setup', 'checking', 'offline', 'ai-unavailable'];
const configurations = {
  ready: 'configured',
  setup: 'missing',
  checking: 'checking',
  offline: 'checking',
  'ai-unavailable': 'provider-unavailable',
} as const;

function Fixture() {
  const [state, setState] = useState<Readiness>('ready');
  const [profile, setProfile] = useState<string | null>(null);
  const [includeCustom, setIncludeCustom] = useState(false);
  const [action, setAction] = useState('');
  const library: KnowledgeCatalog = {
    profiles: [
      ...starterProfiles,
      ...(includeCustom
        ? [{ id: 'custom-fixture', name: 'Example profile', revision: 1, retrieval: true }]
        : []),
    ],
    defaultId: null,
  };
  return (
    <>
      <BeforeConnection
        key={state}
        readiness={state}
        server={
          state === 'checking' ? 'checking' : state === 'offline' ? 'unavailable' : 'reachable'
        }
        configuration={configurations[state]}
        library={library}
        profilePresentation={presentation}
        readinessNote="Simulated readiness in this HTML preview."
        profileId={profile}
        onProfile={setProfile}
        onCreate={() => setAction('Create: ' + (profile ?? 'general'))}
        onSettings={() => setAction('Settings')}
        onConfigure={() => setAction('Configure AI')}
        onTroubleshooting={() => setAction('Troubleshooting')}
        onHistory={() => setAction('Session history')}
        onShare={() => setAction('Share session')}
        onShortcuts={() => setAction('Keyboard shortcuts')}
        onManageProfiles={() => setAction('Manage profiles')}
        onRetry={() => setState('checking')}
        onCompanion={() => setAction('Open Web Companion')}
        busy={false}
        error=""
      />
      <section aria-label="Fixture controls" style={{ padding: 8 }}>
        {states.map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => {
              setState(value);
              setProfile(null);
            }}
          >
            {value}
          </button>
        ))}
        <button type="button" onClick={() => setIncludeCustom((value) => !value)}>
          Toggle custom profile
        </button>
        <output aria-live="polite">{action}</output>
      </section>
    </>
  );
}

const root = document.getElementById('root');
if (root) createRoot(root).render(<Fixture />);
