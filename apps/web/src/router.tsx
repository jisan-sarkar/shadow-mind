import { createBrowserRouter, Navigate } from 'react-router-dom';
import LivePage from './pages/LivePage';

export const router = createBrowserRouter([
  { path: '/live', element: <LivePage /> },
  { path: '*', element: <Navigate to="/live" replace /> },
]);
