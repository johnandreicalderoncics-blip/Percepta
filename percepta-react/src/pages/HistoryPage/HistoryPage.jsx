import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useApiQuery } from '../../hooks/useApiQuery';
import {
  deleteVideo,
  deleteUserVideos,
  fetchUserRecommendations,
  fetchUserVideos,
  toFriendlyError,
} from '../../lib/api';

const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

const titleFromFilename = (filename) => (filename || 'Untitled video').replace(/\.[^/.]+$/, '');

const GROUPS = [
  ['hashtag', 'Hashtags to add'],
  ['keyword', 'Keywords to use'],
  ['audio', 'Audio to try'],
];

const PLATFORMS = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram_reels', label: 'Instagram Reels' },
];

const loadHistory = async () => {
  const [videos, evaluations] = await Promise.all([fetchUserVideos(), fetchUserRecommendations()]);
  const byVideo = new Map();
  for (const evaluation of evaluations) {
    const id = evaluation.video?.video_id;
    const recs = evaluation.recommendation;
    const rec = Array.isArray(recs) ? recs[0] : recs;
    if (!id || !rec) continue;
    const platform = evaluation.platform || 'unknown';
    const perPlatform = byVideo.get(id) || {};
    const current = perPlatform[platform];
    if (!current || evaluation.computed_at > current.computed_at) {
      perPlatform[platform] = { ...rec, computed_at: evaluation.computed_at };
    }
    byVideo.set(id, perPlatform);
  }
  return videos.map((video) => ({ ...video, recommendations: byVideo.get(video.video_id) || {} }));
};

const PlatformRecommendations = ({ recs }) => {
  const available = PLATFORMS.filter((p) => recs[p.id]);
  const [shown, setShown] = useState(available[0]?.id || 'tiktok');
  const rec = recs[shown] || (available.length === 0 ? recs.unknown : null);
  return (
    <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
      <div className="segmented" role="group" aria-label="Platform">
        {PLATFORMS.map((p) => (
          <button key={p.id} type="button" aria-pressed={shown === p.id} onClick={() => setShown(p.id)}>
            {p.label}{recs[p.id] ? '' : ' (none)'}
          </button>
        ))}
      </div>
      {rec
        ? <Recommendation rec={rec} />
        : <p className="empty-state">No recommendations saved for {PLATFORMS.find((p) => p.id === shown)?.label}. Check the video again to generate them.</p>}
    </div>
  );
};

const Recommendation = ({ rec }) => {
  const grouped = { hashtag: [], keyword: [], audio: [] };
  for (const item of rec.items || []) {
    const cat = item.trend?.category?.name?.toLowerCase();
    if (cat in grouped && item.trend?.value) grouped[cat].push(item.trend.value);
  }
  return (
    <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
      <div className="rec-grid" style={{ marginTop: 0 }}>
        <div className="rec-block"><h4>Suggested title</h4><p>{rec.suggested_title}</p></div>
        <div className="rec-block"><h4>Suggested caption</h4><p>{rec.suggested_caption}</p></div>
        <div className="rec-block"><h4>Feedback</h4><p>{rec.feedback_text}</p></div>
      </div>
      <div className="rec-grid" style={{ marginTop: 0 }}>
        {GROUPS.map(([key, label]) => (
          <div className="rec-block" key={key}>
            <h4>{label}</h4>
            {grouped[key].length ? (
              <div className="chip-list">
                {grouped[key].map((v) => <span className="chip" key={v}>{key === 'hashtag' ? `#${v.replace(/^#/, '')}` : v}</span>)}
              </div>
            ) : <p className="form-hint">None</p>}
          </div>
        ))}
      </div>
      <p className="form-hint">Generated {formatDate(rec.computed_at)}</p>
    </div>
  );
};

const HistoryPage = () => {
  const { user } = useAuth();
  const userId = user?.user_id;
  const [searchQuery, setSearchQuery] = useState('');
  const [actionError, setActionError] = useState(null);
  const [clearing, setClearing] = useState(false);

  const { data, loading, error, refetch } = useApiQuery(
    () => (userId ? loadHistory() : Promise.resolve([])),
    [userId]
  );
  const videos = data || [];

  const handleDelete = async (id) => {
    setActionError(null);
    try {
      await deleteVideo(id);
      refetch();
    } catch (err) {
      setActionError(toFriendlyError(err));
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm('Delete every analysis in your history?')) return;
    setActionError(null);
    setClearing(true);
    try {
      await deleteUserVideos();
      refetch();
    } catch (err) {
      setActionError(toFriendlyError(err));
    } finally {
      setClearing(false);
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const filtered = videos.filter((v) => titleFromFilename(v.filename).toLowerCase().includes(query));

  if (loading) return <div className="page-loading"><div className="spinner" />Loading history…</div>;

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">History</h1>
          <p className="page-subtitle">Every video you checked, with its latest recommendations.</p>
        </div>
      </header>

      {(error || actionError) && (
        <div className="status-banner is-bad" role="alert">
          <span>{actionError || toFriendlyError(error)}</span>
          <button type="button" className="btn-secondary" onClick={() => (actionError ? setActionError(null) : refetch())}>
            {actionError ? 'Dismiss' : 'Retry'}
          </button>
        </div>
      )}

      {videos.length === 0 ? (
        !error && (
          <div className="empty-state" style={{ display: 'grid', gap: 12, justifyItems: 'center' }}>
            <h3>No analyses yet</h3>
            <p>Check a video to see it here.</p>
            <Link to="/upload" className="btn-primary">Check a video</Link>
          </div>
        )
      ) : (
        <div className="history-container">
          <div className="history-filters">
            <input type="search" placeholder="Search by file name" className="search-input" style={{ flex: 1, minWidth: 200 }}
              value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} aria-label="Search history" />
            <button type="button" onClick={handleClearAll} className="btn-danger" disabled={clearing}>
              {clearing ? 'Clearing…' : 'Clear all'}
            </button>
          </div>

          <div className="history-entries">
            {filtered.map((video) => (
              <details key={video.video_id} className="history-entry" style={{ display: 'block' }}>
                <summary style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12, cursor: 'pointer', listStyle: 'none' }}>
                  <div className="history-entry-content">
                    <span className="entry-title">{titleFromFilename(video.filename)}</span>
                    <span className="entry-date mono">{formatDate(video.uploaded_at)}</span>
                    <div className="chip-list">
                      {video.content_category && <span className="chip neutral">{video.content_category}</span>}
                      {video.sentiment && <span className="chip neutral">{video.sentiment}</span>}
                      {PLATFORMS.map((p) => (
                        <span key={p.id} className={`pill${video.recommendations[p.id] ? ' good' : ''}`}>
                          {p.label}{video.recommendations[p.id] ? ' ready' : ': none'}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="history-entry-actions">
                    <span className="btn-secondary" aria-hidden="true">Details</span>
                    <button type="button" className="btn-delete-history"
                      onClick={(e) => { e.preventDefault(); handleDelete(video.video_id); }}>
                      Delete
                    </button>
                  </div>
                </summary>
                {video.caption && <p className="form-hint" style={{ marginTop: 12 }}>Your caption: {video.caption}</p>}
                {Object.keys(video.recommendations).length
                  ? <PlatformRecommendations recs={video.recommendations} />
                  : <p className="empty-state" style={{ marginTop: 12 }}>No recommendations were saved for this video. Check it again to generate them.</p>}
              </details>
            ))}
            {filtered.length === 0 && <p className="empty-state">No analyses match “{searchQuery}”.</p>}
          </div>
        </div>
      )}
    </>
  );
};

export default HistoryPage;
