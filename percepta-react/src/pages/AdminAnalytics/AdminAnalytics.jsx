import { useApiQuery } from '../../hooks/useApiQuery';
import { fetchAdminAnalytics, toFriendlyError } from '../../lib/api';

const Breakdown = ({ title, counts }) => {
  const entries = Object.entries(counts || {}).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, n]) => n));
  return (
    <section className="hardcard">
      <h2 className="section-title">{title}</h2>
      {entries.length === 0 ? (
        <p className="empty-state">No data yet.</p>
      ) : (
        <div className="bars">
          {entries.map(([label, n]) => (
            <div className="bar-row" key={label}>
              <span style={{ textTransform: 'capitalize' }}>{label}</span>
              <span className="track"><span className="fill" style={{ width: `${(n / max) * 100}%`, display: 'block' }} /></span>
              <span className="num">{n}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

const AdminAnalytics = () => {
  const { data, loading, error, refetch } = useApiQuery(fetchAdminAnalytics, []);

  if (loading) return <div className="page-loading"><div className="spinner" />Loading analytics…</div>;
  if (error) {
    return (
      <div className="status-banner is-bad">
        <span>{toFriendlyError(error)}</span>
        <button type="button" className="btn-secondary" onClick={refetch}>Retry</button>
      </div>
    );
  }

  const perDay = data.videos.perDay;
  const peak = Math.max(1, ...perDay.map((d) => d.uploads));

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="stats-grid" style={{ marginBottom: 0 }}>
        <div className="stat-box"><span className="stat-label">Accounts</span><span className="stat-value">{data.users.total}</span>
          <span className="stat-change">{data.users.byStatus.pending || 0} pending approval</span></div>
        <div className="stat-box"><span className="stat-label">Videos checked</span><span className="stat-value">{data.videos.total}</span>
          <span className="stat-change">{perDay.reduce((n, d) => n + d.uploads, 0)} in the last 14 days</span></div>
        <div className="stat-box"><span className="stat-label">Evaluations</span><span className="stat-value">{data.evaluations.total}</span>
          <span className="stat-change">With saved recommendations</span></div>
      </div>

      <section className="hardcard">
        <h2 className="section-title">Uploads per day, last 14 days</h2>
        <div className="chart-bars" role="img" aria-label={perDay.map((d) => `${d.day}: ${d.uploads}`).join(', ')}>
          {perDay.map((d) => (
            <div className="col" key={d.day} title={`${d.day}: ${d.uploads}`}>
              <i style={{ height: `${Math.round((d.uploads / peak) * 110)}px` }} />
              <small>{d.day.slice(8)}</small>
            </div>
          ))}
        </div>
      </section>

      <div className="split-2">
        <Breakdown title="Content category (Grok)" counts={data.videos.byCategory} />
        <Breakdown title="Sentiment (Grok)" counts={data.videos.bySentiment} />
      </div>
      <Breakdown title="Accounts by status" counts={data.users.byStatus} />
    </div>
  );
};

export default AdminAnalytics;
