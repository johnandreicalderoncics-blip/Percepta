import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import './Sidebar.css';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/upload', label: 'Upload' },
  { to: '/trends', label: 'Trends' },
  { to: '/history', label: 'History' },
  { to: '/settings', label: 'Settings' },
];

const Sidebar = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, isAdmin, signOut } = useAuth();
  const [returnedFromAdmin, setReturnedFromAdmin] = useState(
    () => sessionStorage.getItem('percepta:admin-returned-to-dashboard') === 'true'
  );

  const userName = user?.name || user?.email?.split('@')[0] || 'User';

  const handleLogout = async () => {
    const { error } = await signOut();
    if (!error) {
      navigate('/');
    }
  };

  const handleAdminReturn = () => {
    sessionStorage.removeItem('percepta:admin-returned-to-dashboard');
    setReturnedFromAdmin(false);
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <span className="logo-text">PERCE<span className="logo-accent">PTA</span></span>
      </div>

      <nav className="sidebar-nav">
        {NAV_ITEMS.map(({ to, label }) => (
          <Link key={to} to={to} className={`nav-item${pathname === to ? ' active' : ''}`} aria-current={pathname === to ? 'page' : undefined}>
            {label}
          </Link>
        ))}
        {isAdmin() && returnedFromAdmin && (
          <Link
            to="/admin/overview"
            className="nav-item nav-item-admin-return"
            onClick={handleAdminReturn}
          >
            Return to Admin Dashboard
          </Link>
        )}
      </nav>

      <div className="sidebar-footer">
        <div className="user-profile">
          <div className="user-avatar" aria-hidden="true">
            {userName.substring(0, 2).toUpperCase()}
          </div>
          <div className="user-info">
            <div className="user-name">{userName}</div>
            <div className="user-email">{user?.email}</div>
          </div>
        </div>
        <button onClick={handleLogout} className="btn-logout">
          Log out
        </button>
      </div>
    </aside>
  );
};

export default Sidebar;
