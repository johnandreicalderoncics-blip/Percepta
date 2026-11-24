import { useState } from 'react';
import Icon from '../../components/Icon';
import { useAdminHealth } from '../../components/useAdminHealth';
import { useApiQuery } from '../../hooks/useApiQuery';
import { fetchTrendRunStatus, refreshTrends, toFriendlyError } from '../../lib/api';

const CATEGORIES = [
  { key: 'audio', label: 'Audio' },
  { key: 'hashtag', label: 'Hashtags' },
  { key: 'keyword', label: 'Keywords' },
];

const SORTS = {
  rank: (a, b) => a.id - b.id,
  tgr: (a, b) => (b.tgr ?? -Infinity) - (a.tgr ?? -Infinity),
  count: (a, b) => b.count - a.count,
};

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const TrendColumn = ({ label, items, sampleSize, sort, onSort, prefix }) => {
  const sorted = [...items].sort(SORTS[sort]);
  const header = (key, text) => (
    <th scope="col" className="sortable" aria-sort={sort === key ? (key === 'rank' ? 'ascending' : 'descending') : 'none'}
      onClick={() => onSort(key)}>{text}</th>
  );
  return (
    <section className="trend-col">
      <div className="trend-col-head">
        <h3>{label}</h3>
        <span className="pill">{items.length}/10</span>
      </div>
      {items.length === 0 ? (
        <p className="empty-state">No active trends in this category.</p>
      ) : (
        <table className="trend-table">
          <thead>
            <tr>{header('rank', '#')}<th scope="col">Trend</th>{header('tgr', 'TGR')}{header('count', 'Share')}</tr>
          </thead>
          <tbody>
            {sorted.map((t) => {
              const share = sampleSize ? (t.count / sampleSize) * 100 : 0;
              return (
                <tr key={`${t.id}-${t.value}`}>
                  <td className="mono rank">{t.id}</td>
                  <td className="value">{prefix}{prefix ? String(t.value).replace(/^#/, '') : t.value}</td>
                  <td className="mono">{t.tgr == null ? <span className="pill good">New</span> : `${t.tgr >= 0 ? '+' : ''}${Number(t.tgr).toFixed(1)}%`}</td>
                  <td>
                    <div className="share" title={`${t.count} of ${sampleSize ?? '?'} sampled posts`}>
                      <span className="share-bar"><i style={{ width: `${Math.min(100, share)}%` }} /></span>
                      <span className="mono">{share.toFixed(0)}%</span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
};

const AdminTrends = () => {
  const { data, loading, error, refetch } = useApiQuery(fetchTrendRunStatus, []);
  const { data: health } = useAdminHealth();
  const [platformId, setPlatformId] = useState('tiktok');
  const [sort, setSort] = useState('rank');
  const [refresh, setRefresh] = useState({ state: 'idle', message: '' });

  const platforms = data?.platforms || [];
  const platform = platforms.find((p) => p.id === platformId) || platforms[0];

  const onRefresh = async () => {
    setRefresh({ state: 'busy', message: '' });
    try {
      await refreshTrends();
      setRefresh({ state: 'ok', message: 'Collection started. Trends update when the run finishes, usually within a few minutes.' });
      window.setTimeout(refetch, 90_000);
    } catch (err) {
      setRefresh({ state: 'error', message: toFriendlyError(err) });
    }
  };

  if (loading) return <div className="page-loading"><div className="spinner" />Loading trends…</div>;
  if (error) {
    return (
      <div className="status-banner is-bad" role="alert">
        <span>{toFriendlyError(error)}</span>
        <button type="button" className="btn-secondary" onClick={refetch}>Retry</button>
      </div>
    );
  }

  const total = data.counts.audio + data.counts.hashtag + data.counts.keyword;
  const engineOk = health?.engine?.ok;

  return (
    <div className="trends-admin">
      <div className="trends-toolbar">
        <div>
          <h2 className="section-title" style={{ margin: 0 }}>Active emerging trends</h2>
          <p className="section-description">Top ten per category and platform, ranked by Trend Growth Rate. Collected daily at 23:00 PHT.</p>
        </div>
        <div className="trends-toolbar-actions">
          <div className="segmented" role="group" aria-label="Platform">
            {platforms.map((p) => (
              <button key={p.id} type="button" aria-pressed={platform?.id === p.id} onClick={() => setPlatformId(p.id)}>{p.name}</button>
            ))}
          </div>
          <button type="button" className="btn-primary" onClick={onRefresh} disabled={refresh.state === 'busy' || engineOk === false}>
            <Icon name="refresh" />{refresh.state === 'busy' ? 'Starting…' : 'Refresh trends'}
          </button>
        </div>
      </div>

      {refresh.message && (
        <div className={`status-banner ${refresh.state === 'ok' ? 'is-good' : 'is-bad'}`} role="status">
          <span>{refresh.message}</span>
          <button type="button" className="btn-error-close" aria-label="Dismiss" onClick={() => setRefresh({ state: 'idle', message: '' })}>×</button>
        </div>
      )}

      <div className="stats-grid" style={{ marginBottom: 0 }}>
        <div className="stat-box"><span className="stat-label">Active records</span><span className="stat-value">{total}</span>
          <span className="stat-change">Across both platforms</span></div>
        {platforms.map((p) => (
          <div className="stat-box" key={p.id}>
            <span className="stat-label">{p.name}</span>
            <span className="stat-value stat-value-sm">{formatDate(p.run?.run_date)}</span>
            <span className="stat-change">{p.run ? `${p.audio.length + p.hashtag.length + p.keyword.length} trends from ${p.run.sample_size ?? '?'} posts` : 'No collection yet'}</span>
          </div>
        ))}
        <div className="stat-box"><span className="stat-label">Collector</span>
          <span className="stat-value stat-value-sm">{engineOk == null ? 'Checking' : engineOk ? 'Online' : 'Offline'}</span>
          <span className={`stat-change${engineOk ? ' positive' : ''}`}>{engineOk === false ? 'Trend engine unreachable; refresh disabled' : 'Trend engine'}</span></div>
      </div>

      {platform && (
        <div className="trend-columns">
          {CATEGORIES.map((c) => (
            <TrendColumn key={c.key} label={c.label} items={platform[c.key]} sampleSize={platform.run?.sample_size}
              sort={sort} onSort={setSort} prefix={c.key === 'hashtag' ? '#' : ''} />
          ))}
        </div>
      )}
    </div>
  );
};

export default AdminTrends;
