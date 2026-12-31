import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FiActivity, FiRepeat, FiBell, FiCalendar, FiCreditCard, FiDownload, FiGrid, FiLogOut,
  FiMenu, FiMessageCircle, FiPlus, FiSettings, FiTarget, FiTrendingUp } from 'react-icons/fi';
import { apiRequest, logout } from '../utils/auth';
import { Brand } from './ui/Elements';
import ThemeSelect from './ui/ThemeSelect';

const groups = [
  ['Workspace', [
    ['/dashboard', 'Overview', FiGrid],
    ['/transactions', 'Transactions', FiRepeat],
    ['/accounts', 'Accounts', FiCreditCard],
    ['/imports', 'Statement imports', FiDownload]
  ]],
  ['Planning', [
    ['/dashboard#budgets', 'Budgets', FiActivity],
    ['/recurring', 'Recurring bills', FiCalendar],
    ['/subscriptions', 'Subscriptions', FiCreditCard],
    ['/goals', 'Savings goals', FiTarget],
    ['/dashboard#financial-health', 'Financial health', FiActivity]
  ]],
  ['Intelligence', [
    ['/chat', 'AI Copilot', FiMessageCircle],
    ['/dashboard#predictive', 'Predictive intelligence', FiTrendingUp],
    ['/simulator', 'Financial Digital Twin', FiActivity]
  ]]
];

function Navigation({ onFollow }) {
  const { pathname, hash } = useLocation();
  return <nav className="workspace-navigation" aria-label="Workspace">
    {groups.map(([title, items]) => <div key={title} className="workspace-nav-group">
      <p>{title}</p>
      <ul>{items.map(([to, label, Icon]) => <li key={to}>
        <Link to={to} onClick={onFollow} aria-current={pathname + hash === to ? 'page' : undefined}>
          <Icon aria-hidden="true" /><span>{label}</span>
        </Link>
      </li>)}</ul>
    </div>)}
  </nav>;
}

export default function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const menu = useRef(null);
  const profileTrigger = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const read = async (path, apply) => {
      try {
        const response = await apiRequest(path, { signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          if (!controller.signal.aborted) apply(data);
        }
      } catch { /* Navigation remains usable when profile or alerts are unavailable. */ }
    };
    const alerts = () => read('/api/notifications', rows => setUnreadCount(rows.filter(row => !row.isRead).length));
    void read('/api/profile', data => setProfile(data.user));
    void alerts();
    const interval = setInterval(alerts, 30000);
    return () => { clearInterval(interval); controller.abort(); };
  }, []);

  const closeMenu = () => { if (menu.current?.open) menu.current.close(); };
  useEffect(() => {
    closeMenu();
    setShowProfileMenu(false);
  }, [location.key]);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 62rem)');
    const closeOnDesktop = () => { if (desktop.matches) closeMenu(); };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, []);

  const signOut = async () => {
    const pending = logout();
    navigate('/login', { replace: true });
    await pending;
  };

  return <>
    <aside className="workspace-sidebar">
      <Brand to="/dashboard" />
      <Link to="/add-transaction" className="mm-button mm-button--primary workspace-add">
        <FiPlus aria-hidden="true" /> Add transaction
      </Link>
      <Navigation />
      <div className="workspace-sidebar-footer">
        <Link className="workspace-settings" to="/profile" aria-current={location.pathname === '/profile' ? 'page' : undefined}>
          <FiSettings aria-hidden="true" /> Settings
        </Link>
        <div className="workspace-profile" onKeyDown={event => {
          if (event.key === 'Escape' && showProfileMenu) { setShowProfileMenu(false); profileTrigger.current?.focus(); }
        }}>
          <button ref={profileTrigger} type="button" className="profile-trigger" aria-expanded={showProfileMenu}
            onClick={() => setShowProfileMenu(value => !value)}>
            <span className="workspace-avatar" aria-hidden="true">{profile?.name?.[0]?.toUpperCase() ?? 'M'}</span>
            <span className="profile-name">{profile?.name || 'My account'}</span>
            <span className="mm-sr-only"> account menu</span>
          </button>
          {showProfileMenu && <div className="workspace-profile-menu">
            <Link to="/profile">View profile</Link>
            <button type="button" onClick={signOut}><FiLogOut aria-hidden="true" /> Logout</button>
          </div>}
        </div>
      </div>
    </aside>
    <header className="workspace-topbar">
      <div className="workspace-topbar-leading">
        <button className="mm-icon-button workspace-mobile-trigger" type="button"
          aria-label="Open navigation" aria-haspopup="dialog" onClick={() => menu.current?.showModal()}>
          <FiMenu aria-hidden="true" />
        </button>
        <span className="workspace-context">Personal workspace</span>
        <div className="workspace-mobile-brand"><Brand to="/dashboard" /></div>
      </div>
      <div className="workspace-topbar-actions">
        <ThemeSelect compact />
        <Link to="/notifications" className="mm-icon-button workspace-alerts" aria-label={unreadCount ? 'Alerts, ' + unreadCount + ' unread' : 'Alerts'}
          aria-current={location.pathname === '/notifications' ? 'page' : undefined}>
          <FiBell aria-hidden="true" />{unreadCount > 0 && <span aria-hidden="true" />}
        </Link>
      </div>
    </header>
    <dialog ref={menu} className="workspace-drawer" aria-label="Workspace navigation">
      <div className="workspace-drawer-head">
        <Brand to="/dashboard" />
        <button className="mm-button mm-button--quiet" onClick={closeMenu}>Close</button>
      </div>
      <Link to="/add-transaction" className="mm-button mm-button--primary workspace-add" onClick={closeMenu}>
        <FiPlus aria-hidden="true" /> Add transaction
      </Link>
      <Navigation onFollow={closeMenu} />
      <Link className="workspace-settings" to="/profile" onClick={closeMenu}><FiSettings aria-hidden="true" /> Settings</Link>
      <button className="mm-button mm-button--quiet" onClick={signOut}><FiLogOut aria-hidden="true" /> Logout</button>
    </dialog>
  </>;
}
