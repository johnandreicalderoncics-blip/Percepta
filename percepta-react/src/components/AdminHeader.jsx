import { Link, useLocation, useNavigate } from 'react-router-dom';
import Icon from './Icon';
import { formatUptime, useAdminHealth } from './useAdminHealth';

const ROUTES = {
  '/admin/overview': 'Overview',
  '/admin/users': 'Users',
  '/admin/trends': 'Trend database',
  '/admin/analytics': 'Analytics',
  '/admin/activity': 'Activity log',
};

const AdminHeader = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: health } = useAdminHealth();
  const title = ROUTES[pathname] || 'Admin';

  const addUser = () => {
    const fire = () => window.dispatchEvent(new CustomEvent('admin:add-user'));
    if (pathname === '/admin/users' || pathname === '/admin/overview') fire();
    else {
      navigate('/admin/users');
      window.setTimeout(fire, 50);
    }
  };


  return (
    <header className="admin-header">
      <a className="admin-skip-link" href="#admin-main">Skip to content</a>
      <div className="admin-header-nav">
        <nav className="admin-breadcrumb" aria-label="Breadcrumb">
          <ol>
            <li><Link to="/admin/overview">Admin</Link></li>
            <li><span aria-current="page">{title}</span></li>
          </ol>
        </nav>
        <h1 className="admin-header-title">{title}</h1>
        <div className="admin-header-meta">
          <span>Server uptime {formatUptime(health?.api?.uptimeSeconds)}</span>
          {health?.database?.latencyMs != null && <span>· DB {health.database.latencyMs} ms</span>}
        </div>
      </div>

      <div className="admin-header-actions">
        <button type="button" className="admin-quick-action is-primary" onClick={addUser}>
          <Icon name="plus" />Add user
        </button>
      </div>
    </header>
  );
};

export default AdminHeader;
