import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import Icon from './Icon';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: 'dashboard' },
  { to: '/upload', label: 'Check a video', icon: 'upload' },
  { to: '/trends', label: 'Trends', icon: 'trends' },
  { to: '/history', label: 'History', icon: 'history' },
  { to: '/settings', label: 'Account', icon: 'settings' },
];

const Sidebar = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, isAdmin, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const userName = user?.name || user?.email?.split('@')[0] || 'User';

  useEffect(() => setOpen(false), [pathname]);

  const handleLogout = async () => {
    const { error } = await signOut();
    if (!error) navigate('/');
  };

  return (
    <aside className={`sidebar${open ? ' is-open' : ''}`}>
      <div className="sidebar-logo">
        <Link to="/dashboard" style={{ color: 'inherit', textDecoration: 'none' }}>
          <span className="logo-text">percepta<span className="logo-accent">.</span></span>
        </Link>
      </div>
      <button type="button" className="menu-toggle" aria-expanded={open} aria-controls="app-nav"
        aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((v) => !v)}>
        <Icon name={open ? 'close' : 'menu'} />
      </button>

      <nav id="app-nav" className="sidebar-nav" aria-label="Main">
        {NAV_ITEMS.map(({ to, label, icon }) => (
          <Link key={to} to={to} className={`nav-item${pathname === to ? ' active' : ''}`}
            aria-current={pathname === to ? 'page' : undefined}>
            <Icon name={icon} />{label}
          </Link>
        ))}
        {isAdmin() && (
          <Link to="/admin/overview" className="nav-item nav-item-admin-return">
            <Icon name="back" />Admin panel
          </Link>
        )}
      </nav>

      <div className="sidebar-footer">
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

export default Sidebar;
