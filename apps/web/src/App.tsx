import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { SessionProvider } from './session/SessionProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useTheme } from './hooks/useTheme';
import { SettingsPanel } from './components/SettingsPanel';

export default function App() {
  const { theme, setTheme } = useTheme();
  return (
    <ErrorBoundary>
      <SessionProvider>
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <header className="topbar">
          <span className="brand">
            <img src="/logo.svg" alt="" width="30" height="30" /> Shadow Mind
          </span>
          <SettingsPanel theme={theme} onChange={setTheme} />
        </header>
        <RouterProvider router={router} />
      </SessionProvider>
    </ErrorBoundary>
  );
}
