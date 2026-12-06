import { useLayoutEffect } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { dashboardToken } from '../lib/history';
import { WorkspaceHeaderActions } from '@shadow-mind/ui';
import { useSession } from '../session/useSession';

const sections = [
  ['/live', 'Workspace'],
  ['/context', 'Context'],
  ['/history', 'History'],
  ['/usage', 'Usage'],
  ['/settings', 'Settings'],
] as const;

export function AppShell() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const { invited, phase } = useSession();
  const open = (section?: string) => navigate('/settings' + (section ? '?section=' + section : ''), { state: { returnTo: pathname + search } });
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
        {!invited && pathname !== '/settings' && (
          <header className="sm-web-header sm-header-host" aria-label="Workspace actions">
            <span>{phase === 'connected' ? 'Connected' : phase === 'reconnecting' ? 'Reconnecting' : 'Not connected'}</span>
            <WorkspaceHeaderActions
              onSettings={() => open()}
              onShare={() => open('share')}
              onHistory={() => navigate('/history')}
              onShortcuts={() => open('shortcuts')}
            />
          </header>
        )}
        <Outlet />
      </div>
    </div>
  );
}
