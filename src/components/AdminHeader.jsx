import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import './AdminHeader.css';

const ROUTES = {
  '/admin/overview': { title: 'System Overview', label: 'Overview' },
  '/admin/users': { title: 'User Management', label: 'User Management' },
  '/admin/trends': { title: 'Trend Database', label: 'Trend Database' },
  '/admin/analytics': { title: 'Analytics', label: 'Analytics' },
  '/admin/settings': { title: 'Settings', label: 'Settings' },
};

const AdminHeader = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [showNotifications, setShowNotifications] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [startedAt] = useState(() => Date.now());
  const [uptime, setUptime] = useState(0);
  const route = ROUTES[pathname] || { title: 'Admin Panel', label: 'Admin Panel' };
  const userName = user?.name || user?.email?.split('@')[0] || 'Admin';

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
      setUptime(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const uptimeText = `${Math.floor(uptime / 60)}m ${uptime % 60}s`;

  const dispatchAdminAction = (action) => {
    const dispatch = () => window.dispatchEvent(new CustomEvent(`admin:${action}`));
    if (pathname === '/admin/overview') {
      dispatch();
    } else {
      navigate('/admin/overview');
      window.setTimeout(dispatch, 0);
    }
  };

  return (
    <header className="admin-header">
      <a className="admin-skip-link" href="#admin-main">Skip to admin content</a>
      <div className="admin-header-nav">
        <nav className="admin-breadcrumb" aria-label="Breadcrumb">
          <ol>
            <li><Link to="/admin/overview">Admin</Link></li>
            <li><span aria-current="page">{route.label}</span></li>
          </ol>
        </nav>
        <h1 className="admin-header-title">{route.title}</h1>
      </div>

      <div className="admin-header-meta">
        <span className="admin-privilege-indicator" title="Signed in with administrator privileges">
          Administrator: {userName}
        </span>
        <span className="admin-runtime" title="Current time and time since this panel loaded">
          {now.toLocaleTimeString()} · Uptime {uptimeText}
        </span>
      </div>

      <div className="admin-header-actions">
        <button type="button" className="admin-quick-action" onClick={() => dispatchAdminAction('add-user')}>Add User</button>
        <button type="button" className="admin-quick-action" onClick={() => dispatchAdminAction('refresh-trends')}>Refresh Trends</button>
        <button type="button" className="admin-quick-action" onClick={() => navigate('/admin/overview#system-logs')}>System Logs</button>
        <button
          type="button"
          className="admin-header-notification-btn"
          onClick={() => setShowNotifications((shown) => !shown)}
          aria-expanded={showNotifications}
          aria-label="Notifications (0 unread)"
        >
          <span aria-hidden="true">!</span>
        </button>
        {showNotifications && (
          <div className="notification-panel" role="dialog" aria-label="Notifications">
            <div className="notification-panel-header">
              <h2>Notifications</h2>
              <button type="button" className="btn-close" onClick={() => setShowNotifications(false)} aria-label="Close notifications">×</button>
            </div>
            <p className="notification-empty">No new notifications.</p>
          </div>
        )}
      </div>
    </header>
  );
};

export default AdminHeader;
