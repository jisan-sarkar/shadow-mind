import { createBrowserRouter } from 'react-router-dom';
import PairingPage from './pages/PairingPage';
import SessionPage from './pages/SessionPage';
import NotFoundPage from './pages/NotFoundPage';
import PracticePage from './pages/PracticePage';

export const router = createBrowserRouter([
  { path: '/', element: <PairingPage /> },
  { path: '/session', element: <SessionPage /> },
  { path: '/practice', element: <PracticePage /> },
  { path: '*', element: <NotFoundPage /> },
]);
