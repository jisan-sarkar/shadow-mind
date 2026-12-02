import { createBrowserRouter } from 'react-router-dom';
import PairingPage from './pages/PairingPage';
import SessionPage from './pages/SessionPage';
import NotFoundPage from './pages/NotFoundPage';
import PracticePage from './pages/PracticePage';
import PracticeProgressPage from './pages/PracticeProgressPage';
import LivePage from './pages/LivePage';

export const router = createBrowserRouter([
  { path: '/', element: <PairingPage /> },
  { path: '/session', element: <SessionPage /> },
  { path: '/live', element: <LivePage /> },
  { path: '/practice', element: <PracticePage /> },
  { path: '/practice/coach', element: <PracticePage coached /> },
  { path: '/practice/progress', element: <PracticeProgressPage /> },
  { path: '*', element: <NotFoundPage /> },
]);
