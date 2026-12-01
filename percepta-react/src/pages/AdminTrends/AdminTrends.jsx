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

const wilson = (count, n) => {
  if (!n || count == null) return null;
  const z = 1.96;
  const p = count / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half) * 100, Math.min(1, centre + half) * 100];
};

const uncertainSet = (items, sampleSize) => {
  const flagged = new Set();
  const ranked = [...items].sort((a, b) => a.id - b.id);
  if (ranked.length < 2) return flagged;
  const boundary = wilson(ranked[ranked.length - 1].count, sampleSize);
  if (!boundary) return flagged;
  for (const t of ranked.slice(-3, -1)) {
    const ci = wilson(t.count, sampleSize);
    if (ci && ci[0] <= boundary[1]) flagged.add(t.id);
  }
  if (flagged.size) flagged.add(ranked[ranked.length - 1].id);
  return flagged;
};

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const TrendColumn = ({ label, items, sampleSize, sort, onSort, prefix }) => {
  const sorted = [...items].sort(SORTS[sort]);
  const uncertain = uncertainSet(items, sampleSize);
  const header = (key, text) => (
    <th scope="col" className="sortable" aria-sort={sort === key ? (key === 'rank' ? 'ascending' : 'descending') : 'none'}
      onClick={() => onSort(key)}>{text}</th>
  );
  return (
    <section className="trend-col">
      <div className="trend-col-head">
        <h3>{label}</h3>
        <span className="pill" title={items.length < 10
          ? `Only ${items.length} met today's occurrence threshold; up to ten are shown when ten qualify.`
          : 'All ten ranked slots filled.'}>{items.length} of 10</span>
        {items.length > 0 && items.length < 10 && (
          <span className="pill warn" style={{ marginLeft: 6 }}>short list</span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="empty-state">No item met the occurrence threshold in this category today.</p>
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
                  <td className="value">{prefix}{prefix ? String(t.value).replace(/^#/, '') : t.value}{uncertain.has(t.id) && (
                    <span className="pill warn" style={{ marginLeft: 6, fontSize: 9.5, padding: '0 6px' }}
                      title={(() => { const ci = wilson(t.count, sampleSize); return ci ? `95% Wilson interval ${ci[0].toFixed(1)}%–${ci[1].toFixed(1)}%, overlaps the #${items.length} cut-off` : ''; })()}>
                      Ranking uncertain
                    </span>
                  )}</td>
                  <td className="mono">{t.tgr == null ? <span className="pill good">New</span> : (
                    <span title={t.status}>{t.tgr > 0 ? '+' : ''}{Number(t.tgr).toFixed(1)}%</span>
                  )}</td>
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
          <p className="section-description">Up to ten per category and platform. An item qualifies by meeting the occurrence threshold; Trend Growth Rate then orders it, new first, then growing, steady and declining. Collected daily at 23:00 PHT.</p>
          <p className="form-hint" style={{ marginTop: 4 }}>A category shows fewer than ten when fewer items met the threshold. Share is not rank order: a steady or declining item can hold a larger share than a new one ranked above it.</p>
          <p className="form-hint" style={{ marginTop: 4 }}>Ranking uncertain: near the last ranked slot and statistically indistinguishable from it (95% Wilson interval).</p>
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
