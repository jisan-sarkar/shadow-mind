import { createBrowserRouter } from 'react-router-dom';
import PairingPage from './pages/PairingPage';
import SessionPage from './pages/SessionPage';
import NotFoundPage from './pages/NotFoundPage';

export const router = createBrowserRouter([
  { path: '/', element: <PairingPage /> },
  { path: '/session', element: <SessionPage /> },
  { path: '*', element: <NotFoundPage /> },
]);
