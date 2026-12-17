import { createBrowserRouter, Navigate, useRouteError } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import LivePage from './pages/LivePage';

function RouteFailure(): never {
  throw useRouteError();
}

export const router = createBrowserRouter([
  {
    Component: AppShell,
    errorElement: <RouteFailure />,
    children: [
      { path: '/live', element: <LivePage />, errorElement: <RouteFailure /> },
      {
        path: '/practice',
        lazy: async () => ({ Component: (await import('./pages/PracticePage')).default }),
        errorElement: <RouteFailure />,
      },
      {
        path: '/history',
        lazy: async () => ({ Component: (await import('./pages/HistoryPage')).HistoryPage }),
        errorElement: <RouteFailure />,
      },
      {
        path: '/history/:id',
        lazy: async () => ({ Component: (await import('./pages/HistoryPage')).HistoryDetail }),
        errorElement: <RouteFailure />,
      },
      {
        path: '/usage',
        lazy: async () => ({ Component: (await import('./pages/HistoryPage')).UsagePage }),
        errorElement: <RouteFailure />,
      },
      {
        path: '/context',
        lazy: async () => ({ Component: (await import('./pages/ContextPage')).default }),
        errorElement: <RouteFailure />,
      },
      {
        path: '/settings',
        lazy: async () => ({ Component: (await import('./pages/SettingsPage')).default }),
        errorElement: <RouteFailure />,
      },
      { path: '/data-settings', element: <Navigate to="/settings?section=data" replace /> },
      { path: '*', element: <Navigate to="/live" replace /> },
    ],
  },
]);
