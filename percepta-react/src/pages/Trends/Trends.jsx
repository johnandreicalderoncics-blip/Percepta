import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import { fetchLatestTrends, toFriendlyError } from '../../lib/api';

const splitMusicTrendValue = (value) => {
  const separatorIndex = value.lastIndexOf(' — ');
  return separatorIndex === -1
    ? { title: value, artist: '' }
    : {
        title: value.slice(0, separatorIndex),
        artist: value.slice(separatorIndex + 3),
      };
};

// A pooled trend may have been counted in an earlier run than the one in the
// page header, so its share uses its own sample and its date is spelled out.
const formatDay = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : '';

const TrendSection = ({ title, description, trends, sampleSize, showMusicArtist = false }) => (
  <section className="trends-section">
    <h2 className="section-title">{title}</h2>
    <p className="section-description">{description}</p>
    {trends.length > 0 ? (
      <ol className="trends-list">
        {trends.map((trend) => {
          const music = showMusicArtist ? splitMusicTrendValue(trend.value) : null;
          return (
            <li key={`${trend.id}-${trend.value}`} className="trend-item">
              <div className="trend-rank">{trend.id}</div>
              <div className="trend-content">
                {music ? (
                  <div className="trend-labels">
                    <span className="trend-value">{music.title}</span>
                    {music.artist && (
                      <span className="trend-artist">by {music.artist}</span>
                    )}
                  </div>
                ) : (
                  <span className="trend-value">{trend.value}</span>
                )}
                <span className="trend-meta">
                  {trend.status === 'New' || trend.tgr == null
                    ? (trend.isCarriedOver ? 'New' : 'New this run')
                    : `${trend.status} · TGR ${trend.tgr > 0 ? '+' : ''}${Number(trend.tgr).toFixed(1)}%`}
                  {trend.isCarriedOver && trend.lastSeenOn
                    ? ` · last seen ${formatDay(trend.lastSeenOn)}`
                    : ''}
                  <span className="trend-count">
                    {trend.count} of {trend.sampleSize ?? sampleSize} sampled posts
                  </span>
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    ) : (
      <p className="trends-empty">No {title.toLowerCase()} available</p>
    )}
    {trends.length > 0 && trends.length < 10 && (
      <p className="form-hint">
        Showing {trends.length} of up to 10. No other item from the last three collections met the
        occurrence threshold.
      </p>
    )}
  </section>
);

const Trends = () => {
  const [selectedPlatformId, setSelectedPlatformId] = useState('');
  const { loading: authLoading } = useAuth();
  const {
    data: trendGroups,
    loading,
    error,
  } = useApiQuery(fetchLatestTrends);
  const platforms = trendGroups?.platforms || [];
  const selectedPlatform =
    platforms.find((platform) => platform.id === selectedPlatformId) || platforms[0] || null;

  if (authLoading) {
    return <div className="page-loading">Loading...</div>;
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">Trend Monitor</h1>
          <p className="page-subtitle">
            Trends are ranked separately from each platform&apos;s sampled posts; they are not platform-wide estimates.
          </p>
        </div>
      </header>

      {error && (
        <div className="status-banner">
          <span>{toFriendlyError(error)}</span>
        </div>
      )}

      {loading && (
        <div className="trends-loading">
          Loading trend data...
        </div>
      )}

      {!loading && !error && trendGroups && selectedPlatform && (
        <>
          <section className="trend-platform-toolbar" aria-label="Trend platform selection">
            <label htmlFor="trend-platform">Platform</label>
            <select
              id="trend-platform"
              value={selectedPlatform.id}
              onChange={(event) => setSelectedPlatformId(event.target.value)}
            >
              {platforms.map((platform) => (
                <option key={platform.id} value={platform.id}>{platform.name}</option>
              ))}
            </select>
            <span className="trend-run-date">
              {selectedPlatform.run
                ? `Latest sample: ${new Date(`${selectedPlatform.run.run_date}T00:00:00`).toLocaleDateString()}`
                : 'No active trend snapshot'}
            </span>
          </section>
          <div className="trends-container">
          <TrendSection
            title="Music Trends"
            description="Audio tracks and sounds active across the latest collections"
            trends={selectedPlatform.audio}
            sampleSize={selectedPlatform.run?.sample_size ?? '?'}
            showMusicArtist
          />
          <TrendSection
            title="Hashtag Trends"
            description="Hashtags active across the latest collections"
            trends={selectedPlatform.hashtag}
            sampleSize={selectedPlatform.run?.sample_size ?? '?'}
          />
          <TrendSection
            title="Keyword Trends"
            description="Caption keywords active across the latest collections"
            trends={selectedPlatform.keyword}
            sampleSize={selectedPlatform.run?.sample_size ?? '?'}
          />
          </div>
        </>
      )}
    </>
  );
};

export default Trends;
