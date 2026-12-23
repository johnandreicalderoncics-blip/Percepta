import { Link } from 'react-router-dom';
import { useApiQuery } from '../hooks/useApiQuery';
import {
  fetchAdminActivity,
  fetchAdminCollectionRuns,
  fetchAdminHealth,
  toFriendlyError,
} from '../lib/api';
import { formatUptime } from './useAdminHealth';
import AdminActivityList from './AdminActivityList';

const serviceRows = [
  ['API', 'api'],
  ['Database', 'database'],
  ['Trend engine', 'engine'],
];

const formatStatus = (status) =>
  status ? status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ') : 'Unknown';

const formatRunTime = (value) => {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
};

const AdminOperations = () => {
  const healthQuery = useApiQuery(fetchAdminHealth, []);
  const runsQuery = useApiQuery(fetchAdminCollectionRuns, []);
  const activityQuery = useApiQuery(() => fetchAdminActivity({ limit: 6 }), []);

  const refresh = () => {
    healthQuery.refetch();
    runsQuery.refetch();
    activityQuery.refetch();
  };

  return (
    <section className="admin-operations" aria-label="Operations overview">
      <div className="admin-operations-grid">
        <section className="hardcard admin-ops-card">
          <div className="admin-ops-heading">
            <div>
              <h2 className="section-title">Service health</h2>
              <p className="section-description">Current API, database, and engine checks.</p>
            </div>
            <button type="button" className="btn-secondary" onClick={healthQuery.refetch}>
              Check again
            </button>
          </div>

          {healthQuery.loading && !healthQuery.data ? (
            <p className="empty-state" role="status">Checking services…</p>
          ) : healthQuery.error ? (
            <div className="admin-ops-error" role="alert">
              <span>{toFriendlyError(healthQuery.error)}</span>
              <button type="button" className="btn-secondary" onClick={healthQuery.refetch}>Retry</button>
            </div>
          ) : (
            <>
              <ul className="admin-health-list">
                {serviceRows.map(([label, key]) => {
                  const service = healthQuery.data?.[key];
                  const state = service?.ok ? 'good' : 'bad';
                  return (
                    <li key={key}>
                      <span className={`admin-health-dot ${state}`} aria-hidden="true" />
                      <strong>{label}</strong>
                      <span className={`admin-health-state ${state}`}>{service?.ok ? 'Operational' : 'Unavailable'}</span>
                      {Number.isFinite(service?.latencyMs) && (
                        <span className="admin-health-detail">{service.latencyMs} ms</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="admin-ops-footnote">
                API uptime: {formatUptime(healthQuery.data?.api?.uptimeSeconds)}
                {Number.isFinite(healthQuery.data?.database?.latencyMs)
                  ? ` · Database response: ${healthQuery.data.database.latencyMs} ms`
                  : ''}
              </p>
            </>
          )}
        </section>

        <section className="hardcard admin-ops-card">
          <div className="admin-ops-heading">
            <div>
              <h2 className="section-title">Recent trend collections</h2>
              <p className="section-description">Latest collection runs across supported platforms.</p>
            </div>
            <Link to="/admin/trends" className="btn-secondary">Manage</Link>
          </div>

          {runsQuery.loading && !runsQuery.data ? (
            <p className="empty-state" role="status">Loading collection runs…</p>
          ) : runsQuery.error ? (
            <div className="admin-ops-error" role="alert">
              <span>{toFriendlyError(runsQuery.error)}</span>
              <button type="button" className="btn-secondary" onClick={runsQuery.refetch}>Retry</button>
            </div>
          ) : runsQuery.data?.runs?.length ? (
            <ul className="admin-run-list">
              {runsQuery.data.runs.map((run) => {
                const status = run.status || run.run_status;
                const tone = status === 'successful' || status === 'complete'
                  ? 'good'
                  : status === 'running'
                    ? 'warn'
                    : 'bad';
                return (
                  <li key={run.run_id} className="admin-run-item">
                    <div className="admin-run-main">
                      <strong>{run.platform_name}</strong>
                      <span>{formatRunTime(run.started_at || `${run.run_date}T00:00:00Z`)}</span>
                    </div>
                    <div className="admin-run-meta">
                      <span className={`admin-run-status ${tone}`}>{formatStatus(status)}</span>
                      <span>{run.sample_size} sampled</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty-state">No collection runs recorded yet.</p>
          )}
        </section>
      </div>

      <section className="hardcard admin-ops-card admin-activity-card">
        <div className="admin-ops-heading">
          <div>
            <h2 className="section-title">Recent admin activity</h2>
            <p className="section-description">A record of account-management and collection actions.</p>
          </div>
          <Link to="/admin/activity" className="btn-secondary">View activity log</Link>
        </div>
        {activityQuery.loading && !activityQuery.data ? (
          <p className="empty-state" role="status">Loading activity…</p>
        ) : activityQuery.error ? (
          <div className="admin-ops-error" role="alert">
            <span>{toFriendlyError(activityQuery.error)}</span>
            <button type="button" className="btn-secondary" onClick={activityQuery.refetch}>Retry</button>
          </div>
        ) : activityQuery.data?.activities?.length ? (
          <AdminActivityList activities={activityQuery.data.activities} />
        ) : (
          <p className="empty-state">No admin actions recorded yet.</p>
        )}
      </section>

      <button type="button" className="admin-operations-refresh" onClick={refresh}>
        Refresh operations data
      </button>
    </section>
  );
};

export default AdminOperations;
