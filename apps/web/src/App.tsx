import { RouterProvider } from 'react-router-dom';
import { router } from './router';
import { SessionProvider } from './session/SessionProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useTheme } from './hooks/useTheme';

export default function App() {
  useTheme();
  return (
    <ErrorBoundary>
      <SessionProvider>
        <a
          className="skip-link"
          href="#main-content"
          onClick={(event) => {
            const main = document.getElementById('main-content');
            if (!main) return;
            event.preventDefault();
            main.focus();
          }}
        >
          Skip to content
        </a>
        <RouterProvider router={router} />
      </SessionProvider>
    </ErrorBoundary>
  );
}
