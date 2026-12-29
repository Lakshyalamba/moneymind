import { useEffect, useSyncExternalStore } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { browserAuth } from '../utils/auth';
import Sidebar from './Sidebar';
import '../styles/dashboard.css';

function AppLayout() {
  const session = useSyncExternalStore(browserAuth.subscribe, browserAuth.getSnapshot);
  useEffect(() => {
    if (session === 'loading') browserAuth.verify();
  }, [session]);

  if (session === 'loading') return <p role="status">Checking your session…</p>;
  if (session === 'unavailable') {
    return <p role="alert">Session verification is unavailable. Reload to try again.</p>;
  }
  if (session !== 'authenticated' && session !== 'checking') return <Navigate to="/login" replace />;

  return (
    <div className="dashboard-layout" data-protected-session hidden={session === 'checking'}>
      <Sidebar />
      <main className="dashboard-content">
        <Outlet />
      </main>
    </div>
  );
}

export default AppLayout;
