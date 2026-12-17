import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import LivePage from '../src/pages/LivePage';
import { SessionContext } from '../src/session/SessionProvider';

function renderCompanion(invited: boolean) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/live']}>
      <SessionContext.Provider value={{
        phase: 'connected',
        capture: null,
        live: null,
        controls: null,
        notice: '',
        ending: false,
        updating: false,
        invited,
        pair: vi.fn(async () => {}),
        disconnect: vi.fn(async () => {}),
        leave: vi.fn(),
        setControl: vi.fn(async () => {}),
        setProfile: vi.fn(async () => {}),
        setPreferences: vi.fn(async () => {}),
        ask: vi.fn(async () => ({})),
      }}>
        <LivePage />
      </SessionContext.Provider>
    </MemoryRouter>,
  );
}

it('renders the same interactive workspace for full and invited companions', () => {
  sessionStorage.removeItem('shadow-mind-history-follow-up');
  for (const invited of [false, true]) {
    const html = renderCompanion(invited);
    for (const label of [
      'aria-label="Settings"',
      'aria-label="More actions"',
      'aria-label="Session controls"',
      'aria-label="Answer preferences"',
      'Automatic answers',
      'Screenshot',
      'Pause',
      'No answers yet',
      'Ask AI or turn on an authorized input.',
      'Ask Shadow Mind',
      'Leave session',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('Answers appear here from the connected session.');
    expect(html).not.toContain('End session');
  }
});
