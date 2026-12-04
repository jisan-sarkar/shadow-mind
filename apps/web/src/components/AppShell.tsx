import { useLayoutEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { dashboardToken } from '../lib/history';

const sections = [
  ['/live', 'Workspace'],
  ['/context', 'Context'],
  ['/history', 'History'],
  ['/usage', 'Usage'],
  ['/settings', 'Settings'],
] as const;

export function AppShell() {
  const { pathname, hash } = useLocation();
  useLayoutEffect(() => {
    if (hash) void dashboardToken();
  }, [hash]);
  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <Link to="/live" className="app-brand" aria-label="Shadow Mind workspace">
          <img src="/logo.svg" width="26" height="26" alt="" />
          <span>Shadow Mind</span>
        </Link>
        <nav aria-label="Primary navigation">
          {sections.map(([path, label]) => (
            <NavLink
              key={path}
              to={path}
              aria-current={path === '/live' && pathname === '/practice' ? 'location' : undefined}
              data-current={path === '/live' && pathname === '/practice' ? 'true' : undefined}
            >
              {label}
            </NavLink>
          ))}
        </nav>
        <small className="app-hosting">Self-hosted</small>
      </aside>
      <div className="app-content">
        <Outlet />
      </div>
    </div>
  );
}
