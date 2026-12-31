import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { browserAuth } from '../utils/auth';
import Sidebar from './Sidebar';

function AppLayout() {
  const session = useSyncExternalStore(browserAuth.subscribe, browserAuth.getSnapshot);
  const location = useLocation();
  const main = useRef(null);
  const lastPage = useRef(null);
  useEffect(() => {
    if (session === 'loading') browserAuth.verify();
  }, [session]);

  useEffect(() => {
    if (session !== 'authenticated' || !main.current) return;
    const page = location.pathname + location.hash;
    if (lastPage.current === page) return;
    if (location.hash) {
      const section = location.hash.slice(1);
      const focusTarget = () => {
        const target = document.getElementById(section);
        if (!target || !main.current?.contains(target)) return false;
        lastPage.current = page;
        target.scrollIntoView({ block: 'start' });
        target.focus({ preventScroll: true });
        return true;
      };
      if (focusTarget()) return;
      const observer = new MutationObserver(() => { if (focusTarget()) observer.disconnect(); });
      observer.observe(main.current, { childList: true, subtree: true });
      return () => observer.disconnect();
    }
    const navigated = lastPage.current !== null;
    lastPage.current = page;
    window.scrollTo(0, 0);
    const target = main.current;
    if (navigated && document.activeElement !== target) target.focus({ preventScroll: true });
  }, [location.pathname, location.hash, session]);

  if (session === 'loading') return <p className="workspace-status" role="status">Checking your session…</p>;
  if (session === 'unavailable') return <p className="workspace-status" role="alert">Session verification is unavailable. Reload to try again.</p>;
  if (session !== 'authenticated' && session !== 'checking') return <Navigate to="/login" replace />;

  return <div className="dashboard-layout workspace-layout" data-protected-session hidden={session === 'checking'}>
    <a className="workspace-skip" href="#workspace-content" onClick={event => {
      event.preventDefault();
      main.current?.scrollIntoView();
      main.current?.focus();
    }}>Skip to content</a>
    <Sidebar />
    <main className="dashboard-content workspace-main" id="workspace-content" ref={main} tabIndex={-1}>
      <Outlet />
    </main>
  </div>;
}

export default AppLayout;
