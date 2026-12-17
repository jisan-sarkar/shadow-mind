import { useLayoutEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { dashboardToken } from '../lib/history';

export function AppShell() {
  const { hash } = useLocation();
  useLayoutEffect(() => {
    if (hash) void dashboardToken();
  }, [hash]);
  return <div className="app-shell sm-companion-app"><div className="app-content"><Outlet /></div></div>;
}
