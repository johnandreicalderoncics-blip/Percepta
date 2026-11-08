import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useApiQuery } from '../hooks/useApiQuery';
import { fetchTrendRunStatus } from '../lib/api';
import './AdminNav.css';

const ADMIN_NAV_ITEMS = [
  { to: '/admin/overview', label: 'System Overview' },
  { to: '/admin/users', label: 'User Management' },
  { to: '/admin/trends', label: 'Trend Database' },
  { to: '/admin/analytics', label: 'Analytics' },
  { to: '/admin/settings', label: 'Settings' },
];

const AdminNav = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const trendsQuery = useApiQuery(fetchTrendRunStatus, []);
  const { error: trendsError, refetch: refetchTrends } = trendsQuery;
  const userName = user?.name || user?.email?.split('@')[0] || 'Admin';
  const serviceOnline = !trendsError;

  useEffect(() => {
    const timer = window.setInterval(() => refetchTrends(), 30000);
    return () => window.clearInterval(timer);
  }, [refetchTrends]);

  const handleLogout = async () => {
    const { error } = await signOut();
    if (!error) navigate('/');
  };

  const closeMenu = () => setIsOpen(false);
  const returnToDashboard = () => {
    sessionStorage.setItem('percepta:admin-returned-to-dashboard', 'true');
    closeMenu();
  };

  return (
    <aside className="admin-nav">
      <div className="admin-nav-logo">
        <span className="logo-text">PERCE<span className="logo-accent">PTA</span></span>
        <span className="admin-badge" role="status" aria-label="Administrator mode">ADMIN</span>
      </div>

      <button
        type="button"
        className="admin-menu-toggle"
        aria-expanded={isOpen}
        aria-controls="admin-navigation"
        onClick={() => setIsOpen((open) => !open)}
      >
        {isOpen ? 'Close menu' : 'Open menu'}
      </button>

      <nav
        id="admin-navigation"
        className={`admin-nav-items${isOpen ? ' is-open' : ''}`}
        aria-label="Admin navigation"
      >
        {ADMIN_NAV_ITEMS.map(({ to, label }) => (
          <Link
            key={to}
            to={to}
            className={`admin-nav-item${pathname === to ? ' active' : ''}`}
            aria-current={pathname === to ? 'page' : undefined}
            onClick={closeMenu}
          >
            {label}
          </Link>
        ))}
        <Link to="/dashboard" className="admin-nav-item admin-nav-item-return" onClick={returnToDashboard}>
          Return to Dashboard
        </Link>
      </nav>

      <div className="admin-nav-system-health" role="status" aria-live="polite">
        <div className="system-health-label">System Status</div>
        <div className="system-health-indicators">
          <div className={`health-indicator${serviceOnline ? '' : ' error'}`} title="Trend API reachability">
            <span className="health-dot" aria-hidden="true" />
            <span className="health-label">Trend API: {serviceOnline ? 'Online' : 'Unavailable'}</span>
          </div>
          <div className={`health-indicator${serviceOnline ? '' : ' error'}`} title="Database-backed trend service reachability">
            <span className="health-dot" aria-hidden="true" />
            <span className="health-label">Trend data: {serviceOnline ? 'Available' : 'Unavailable'}</span>
          </div>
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
        <button
          type="button"
          onClick={() => {
            sessionStorage.removeItem('percepta:admin-returned-to-dashboard');
            handleLogout();
          }}
          className="btn-logout"
        >
          Log out
        </button>
      </div>
    </aside>
  );
};

export default AdminNav;
