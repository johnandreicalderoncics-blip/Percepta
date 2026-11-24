import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { refreshTrends, toFriendlyError } from '../lib/api';
import Icon from './Icon';
import { formatUptime, useAdminHealth } from './useAdminHealth';

const ROUTES = {
  '/admin/overview': 'Overview',
  '/admin/users': 'Users',
  '/admin/trends': 'Trend database',
  '/admin/analytics': 'Analytics',
};

const AdminHeader = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data: health } = useAdminHealth();
  const [refresh, setRefresh] = useState({ state: 'idle', message: '' });
  const title = ROUTES[pathname] || 'Admin';

  const addUser = () => {
    const fire = () => window.dispatchEvent(new CustomEvent('admin:add-user'));
    if (pathname === '/admin/users' || pathname === '/admin/overview') fire();
    else {
      navigate('/admin/users');
      window.setTimeout(fire, 50);
    }
  };

  const onRefresh = async () => {
    setRefresh({ state: 'busy', message: '' });
    try {
      await refreshTrends();
      setRefresh({ state: 'ok', message: 'Collection started. Trends update when the run finishes (a few minutes).' });
    } catch (err) {
      setRefresh({ state: 'error', message: toFriendlyError(err) });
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
        <button type="button" className="admin-quick-action" onClick={onRefresh} disabled={refresh.state === 'busy'}>
          <Icon name="refresh" />{refresh.state === 'busy' ? 'Starting…' : 'Refresh trends'}
        </button>
        <button type="button" className="admin-quick-action is-primary" onClick={addUser}>
          <Icon name="plus" />Add user
        </button>
      </div>
      {refresh.message && (
        <div className={`status-banner ${refresh.state === 'ok' ? 'is-good' : 'is-bad'}`} style={{ width: '100%', margin: 0 }} role="status">
          <span>{refresh.message}</span>
          <button type="button" className="btn-error-close" aria-label="Dismiss" onClick={() => setRefresh({ state: 'idle', message: '' })}>×</button>
        </div>
      )}
    </header>
  );
};

export default AdminHeader;
