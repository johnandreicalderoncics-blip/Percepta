import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import Icon from './Icon';
import { useAdminHealth } from './useAdminHealth';

const ADMIN_NAV_ITEMS = [
  { to: '/admin/overview', label: 'Overview', icon: 'dashboard' },
  { to: '/admin/users', label: 'Users', icon: 'users' },
  { to: '/admin/trends', label: 'Trend database', icon: 'database' },
  { to: '/admin/analytics', label: 'Analytics', icon: 'chart' },
  { to: '/admin/activity', label: 'Activity log', icon: 'history' },
];

const HealthRow = ({ label, state }) => (
  <div className={`health-indicator${state === false ? ' error' : state == null ? ' unknown' : ''}`}>
    <span className="health-dot" aria-hidden="true" />
    <span className="health-label">{label}: {state == null ? 'Checking' : state ? 'OK' : 'Down'}</span>
  </div>
);

const AdminNav = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const { data: health, error } = useAdminHealth();
  const userName = user?.name || user?.email?.split('@')[0] || 'Admin';

  useEffect(() => setOpen(false), [pathname]);

  const handleLogout = async () => {
    const { error: signOutError } = await signOut();
    if (!signOutError) navigate('/');
  };

  return (
    <aside className={`admin-nav${open ? ' is-open' : ''}`}>
      <div className="admin-nav-logo">
        <span className="logo-text">percepta<span className="logo-accent">.</span></span>
        <span className="admin-badge" style={{ marginLeft: 10 }}>Admin</span>
      </div>
      <button type="button" className="admin-menu-toggle" aria-expanded={open} aria-controls="admin-navigation"
        aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
        <Icon name={open ? 'close' : 'menu'} />
      </button>

      <nav id="admin-navigation" className="admin-nav-items" aria-label="Admin navigation">
        {ADMIN_NAV_ITEMS.map(({ to, label, icon }) => (
          <Link key={to} to={to} className={`admin-nav-item${pathname === to ? ' active' : ''}`}
            aria-current={pathname === to ? 'page' : undefined}>
            <Icon name={icon} />{label}
          </Link>
        ))}
        <Link to="/dashboard" className="admin-nav-item admin-nav-item-return">
          <Icon name="back" />Creator view
        </Link>
      </nav>

      <div className="admin-nav-system-health" role="status" aria-live="polite">
        <div className="system-health-label">System status</div>
        <div className="system-health-indicators">
          <HealthRow label="API" state={error ? false : health ? health.api.ok : null} />
          <HealthRow label="Database" state={error ? null : health ? health.database.ok : null} />
          <HealthRow label="Trend engine" state={error ? null : health ? health.engine.ok : null} />
        </div>
      </div>

      <div className="admin-nav-footer">
        <div className="user-profile">
          <div className="user-avatar" aria-hidden="true">{userName.substring(0, 2).toUpperCase()}</div>
          <div className="user-info">
            <div className="user-name">{userName}</div>
            <div className="user-email">{user?.email}</div>
          </div>
        </div>
        <button type="button" onClick={handleLogout} className="btn-logout">Log out</button>
      </div>
    </aside>
  );
};

export default AdminNav;
