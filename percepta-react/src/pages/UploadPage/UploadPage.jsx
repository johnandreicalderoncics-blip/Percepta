import { useEffect, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import {
  analyzeVideoFile,
  saveVideo,
  scoreVideo,
  toFriendlyError,
} from '../../lib/api';

const MAX_BYTES = 100 * 1024 * 1024;
const MAX_SECONDS = 60;
const TYPES = ['video/mp4', 'video/quicktime'];
const PLATFORMS = [
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram_reels', label: 'Instagram Reels' },
];
const STEPS = [
  { id: 'save', label: 'Saving your metadata' },
  { id: 'extract', label: 'Reading speech and on-screen text' },
  { id: 'tiktok', label: 'Scoring and recommendations for TikTok' },
  { id: 'instagram_reels', label: 'Scoring and recommendations for Instagram Reels' },
];
const EMPTY_META = { hashtags: '', keywords: '', audioTitle: '' };

const readDuration = (file) =>
  new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => resolve({ duration: video.duration, width: video.videoWidth, height: video.videoHeight });
    video.onerror = () => resolve(null);
    video.src = URL.createObjectURL(file);
  });

const platformLabel = (id) => PLATFORMS.find((p) => p.id === id)?.label || id;

const CATEGORY_LABELS = { audio: 'Audio', hashtag: 'Hashtags', keyword: 'Keywords' };
const show = (category, value) => (category === 'hashtag' ? `#${String(value).replace(/^#/, '')}` : value);
const TRAJECTORY = { Growing: 'rising', Steady: 'steady', Declining: 'declining' };

const statusText = (status, tgr) => {
  if (status === 'New') return 'New';
  const trajectory = TRAJECTORY[status];
  if (!trajectory || tgr == null) return status || '';
  return `${trajectory}, TGR ${tgr > 0 ? '+' : ''}${Number(tgr).toFixed(0)}%`;
};
const formatDay = (iso) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : 'unknown date';

const PlatformResult = ({ platformId, entry, onRetry, busy }) => {
  const name = platformLabel(platformId);
  if (!entry || entry.error) {
    return (
      <div className="status-banner is-bad" role="alert">
        <span>{name} could not be scored{entry?.error ? `: ${entry.error}` : '.'}</span>
        <button type="button" className="btn-secondary" onClick={() => onRetry(platformId)} disabled={busy}>Try again</button>
      </div>
    );
  }
  const { score } = entry;
  const recommendation = score.recommendation;
  const elements = score.elements || [];
  const aligned = elements.filter((e) => e.matched);
  const offTrend = elements.filter((e) => !e.matched);
  const items = recommendation?.items || [];
  const byCategory = Object.fromEntries(score.category_scores.map((c) => [c.category, c]));

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="hardcard">
        <div className="result-head">
          <div className="score-dial" style={{ '--v': score.score }} role="img" aria-label={`${name} Platform Fit Score ${score.score.toFixed(0)} percent`}>
            <div><strong>{score.score.toFixed(0)}%</strong><span>Fit score</span></div>
          </div>
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <span className="eyebrow">1 · {name} Platform Fit Score</span>
              <h2 style={{ fontSize: 22, marginTop: 4 }}>{score.matched_elements} of {score.total_elements} elements match an active trend</h2>
              <p className={`form-hint${score.stale ? '' : ''}`} style={{ marginTop: 4 }}>
                Based on {name} trends collected {formatDay(score.trend_date)}
                {score.stale && <span className="pill warn" style={{ marginLeft: 8 }}>Based on older data</span>}
              </p>
            </div>
            <div>
              <span className="eyebrow">2 · Breakdown</span>
              <div className="bars" style={{ marginTop: 8 }}>
                {['audio', 'hashtag', 'keyword'].map((cat) => {
                  const c = byCategory[cat];
                  return (
                    <div className="bar-row" key={cat}>
                      <span>{CATEGORY_LABELS[cat]}</span>
                      {c ? (
                        <span className="track"><span className="fill" style={{ width: `${c.score}%`, display: 'block' }} /></span>
                      ) : (
                        <span className="form-hint">Not submitted</span>
                      )}
                      <span className="num">{c ? `${c.matched_elements}/${c.total_elements}` : '—'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="hardcard">
        <h2 className="section-title">3 · Aligned with current trends</h2>
        {aligned.length ? (
          <div className="chip-list">
            {aligned.map((e) => (
              <span key={`${e.category}-${e.value}`} className="chip" title={`Matches active trend: ${e.matched_trend || e.value}`}>
                ✓ {show(e.category, e.value)}
                {statusText(e.matched_status, e.matched_tgr) && <span style={{ opacity: 0.75, fontWeight: 500 }}> · {statusText(e.matched_status, e.matched_tgr)}</span>}
              </span>
            ))}
          </div>
        ) : <p className="form-hint">None of the submitted elements match an active {name} trend.</p>}
      </section>

      <section className="hardcard">
        <h2 className="section-title">4 · Off-trend elements and suggestions</h2>
        {!recommendation ? (
          <div className="status-banner is-bad" role="status">
            <span>Recommendations could not be generated{score.recommendation_error ? `: ${score.recommendation_error}` : '.'}</span>
            <button type="button" className="btn-secondary" onClick={() => onRetry(platformId)} disabled={busy}>Try again</button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            {['audio', 'hashtag', 'keyword'].map((cat) => {
              const off = offTrend.filter((e) => e.category === cat);
              const sugg = items.filter((i) => i.category === cat);
              if (!off.length && !sugg.length) return null;
              return (
                <div className="rec-block" key={cat}>
                  <h4>{CATEGORY_LABELS[cat]}{!byCategory[cat] ? ' · not submitted' : ''}</h4>
                  {off.length > 0 && (
                    <p className="form-hint">Off-trend: {off.map((e) => show(cat, e.value)).join(', ')}</p>
                  )}
                  {sugg.length ? (
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
                      {sugg.map((i) => (
                        <li key={`${cat}-${i.value}`}>
                          {i.replaces ? <>Replace <strong>{show(cat, i.replaces)}</strong> with </> : <>Add </>}
                          <span className="chip">{show(cat, i.value)}</span>
                          {i.reason && <span className="form-hint"> ({i.reason})</span>}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="form-hint">No suitable trend found; keep your original element.</p>}
                </div>
              );
            })}
            <div className="rec-grid" style={{ marginTop: 0 }}>
              <div className="rec-block"><h4>Suggested title</h4><p>{recommendation.suggested_title}</p></div>
              <div className="rec-block"><h4>Suggested caption</h4><p>{recommendation.suggested_caption}</p></div>
              <div className="rec-block"><h4>Feedback</h4><p>{recommendation.feedback_text}</p></div>
            </div>
            <p className="form-hint">Every suggested hashtag, keyword and audio comes from the current active {name} trend list. Keywords you did not type were taken from the video's speech and on-screen text.</p>
          </div>
        )}
      </section>

      <p className="form-hint" style={{ padding: '0 4px' }}>
        5 · This score reflects alignment with current emerging trends on {name} and does not predict views or engagement.
      </p>
    </div>
  );
};

const UploadPage = () => {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [aspectWarning, setAspectWarning] = useState(null);
  const [meta, setMeta] = useState(EMPTY_META);
  const [step, setStep] = useState(null);
  const [error, setError] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [results, setResults] = useState(null);
  const [shown, setShown] = useState('tiktok');
  const videoIdRef = useRef(null);
  const analysisRef = useRef(null);

  useEffect(() => () => previewUrl && URL.revokeObjectURL(previewUrl), [previewUrl]);

  const pickFile = async (picked) => {
    setError(null);
    if (!picked) return;
    if (!TYPES.includes(picked.type)) return setError('Upload an MP4 or MOV video.');
    if (picked.size > MAX_BYTES) return setError('Videos must be 100 MB or smaller.');
    const info = await readDuration(picked);
    if (info == null) return setError('This file could not be read as a video.');
    const { duration, width, height } = info;
    const ratio = width && height ? width / height : null;
    setAspectWarning(ratio && Math.abs(ratio - 9 / 16) > 0.05
      ? `This video is ${width}×${height}, not vertical 9:16. It will still be analysed, but vertical is recommended for TikTok and Reels.`
      : null);
    if (duration > MAX_SECONDS + 0.5) return setError(`Videos must be ${MAX_SECONDS} seconds or shorter (this one is ${Math.round(duration)} s).`);
    setFile(picked);
    setPreviewUrl(URL.createObjectURL(picked));
    videoIdRef.current = null;
    analysisRef.current = null;
  };

  const reset = () => {
    setFile(null);
    setPreviewUrl(null);
    setAspectWarning(null);
    setResults(null);
    setAnalysis(null);
    setMeta(EMPTY_META);
    setStep(null);
    setShown('tiktok');
    videoIdRef.current = null;
    analysisRef.current = null;
  };

  const scoreOne = async (platformId) => {
    setStep(platformId);
    try {
      return { score: await scoreVideo(videoIdRef.current, platformId) };
    } catch (err) {
      return { error: toFriendlyError(err) };
    }
  };

  const run = async () => {
    setError(null);
    try {
      if (!videoIdRef.current) {
        setStep('save');
        videoIdRef.current = await saveVideo({ filename: file.name, caption: '', ...meta });
      }
      if (!analysisRef.current) {
        setStep('extract');
        analysisRef.current = await analyzeVideoFile(videoIdRef.current, file);
      }
      setAnalysis(analysisRef.current);
      const next = {};
      for (const p of PLATFORMS) next[p.id] = await scoreOne(p.id);
      if (Object.values(next).every((r) => r.error)) {
        setError(next.tiktok.error);
        return;
      }
      setResults(next);
      setShown(next.tiktok.error ? 'instagram_reels' : 'tiktok');
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setStep(null);
    }
  };

  const retry = async (platformId) => {
    const entry = await scoreOne(platformId);
    setStep(null);
    setResults((r) => ({ ...r, [platformId]: entry }));
  };

  const busy = step !== null;
  const metaField = (key) => ({ value: meta[key], onChange: (e) => setMeta((m) => ({ ...m, [key]: e.target.value })), disabled: busy });

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">Check a video</h1>
          <p className="page-subtitle">Up to 60 seconds. Add the hashtags, keywords and audio you plan to use; Percepta scores it for TikTok and Instagram Reels.</p>
        </div>
      </header>

      {error && (
        <div className="status-banner is-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-error-close" aria-label="Dismiss" onClick={() => setError(null)}>×</button>
        </div>
      )}

      {results && !busy ? (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="stats-grid" style={{ marginBottom: 0 }}>
            {PLATFORMS.map((p) => (
              <button key={p.id} type="button" className="stat-box" onClick={() => setShown(p.id)}
                aria-pressed={shown === p.id}
                style={{ textAlign: 'left', cursor: 'pointer', borderColor: shown === p.id ? 'var(--ink)' : undefined, borderWidth: shown === p.id ? 2 : 1 }}>
                <span className="stat-label">{p.label}</span>
                <span className="stat-value">{results[p.id]?.score ? `${results[p.id].score.score.toFixed(0)}%` : '—'}</span>
                <span className="stat-change">{results[p.id]?.score ? 'Platform Fit Score' : 'Not scored'}{shown === p.id ? ' · showing' : ''}</span>
              </button>
            ))}
          </div>

          <PlatformResult platformId={shown} entry={results[shown]} onRetry={retry} busy={busy} />

          {analysis && (
            <section className="hardcard">
              <h2 className="section-title">What Percepta read from the video</h2>
              <div className="chip-list" style={{ marginBottom: 12 }}>
                <span className="chip neutral">Category: {analysis.content_category}</span>
                <span className="chip neutral">Sentiment: {analysis.sentiment}</span>
              </div>
              <div className="split-2">
                <div className="rec-block"><h4>Speech (Whisper)</h4><p className="extracted">{analysis.transcript || 'No speech detected.'}</p></div>
                <div className="rec-block"><h4>On-screen text (EasyOCR)</h4><p className="extracted">{analysis.onscreen_text || 'No on-screen text detected.'}</p></div>
              </div>
            </section>
          )}

          <div className="upload-actions">
            <button type="button" className="btn-secondary" onClick={reset}>Check another video</button>
          </div>
        </div>
      ) : (
        <div className="upload-layout">
          <section className="hardcard" style={{ display: 'grid', gap: 16 }}>
            <h2 className="section-title" style={{ margin: 0 }}>1. Video</h2>
            {file ? (
              <div className="file-chip">
                <video src={previewUrl} muted playsInline />
                <div className="meta">
                  <span className="name">{file.name}</span>
                  <span className="form-hint mono">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                  {!busy && <button type="button" className="link" style={{ justifySelf: 'start', fontSize: 13 }} onClick={reset}>Remove</button>}
                </div>
              </div>
            ) : (
              <label
                className={`upload-area${dragging ? ' is-dragging' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => { e.preventDefault(); setDragging(false); pickFile(e.dataTransfer.files[0]); }}
              >
                <Icon name="film" />
                <h3>Drop your video here</h3>
                <p className="form-hint">or <span className="link">choose a file</span>. MP4 or MOV, 60 s and 100 MB max. Vertical 9:16 recommended.</p>
                <input type="file" accept="video/mp4,video/quicktime" className="file-input"
                  onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ''; }} />
              </label>
            )}

            {aspectWarning && file && (
              <div className="status-banner" role="status" style={{ marginBottom: 0 }}><span>{aspectWarning}</span></div>
            )}

            {step && (
              <ol className="steps" aria-live="polite">
                {STEPS.map((s, i) => {
                  const current = STEPS.findIndex((x) => x.id === step);
                  const cls = i < current ? 'is-done' : i === current ? 'is-active' : '';
                  return <li key={s.id} className={cls}><span className="dot">{i < current ? '✓' : i + 1}</span>{s.label}</li>;
                })}
              </ol>
            )}
          </section>

          <section className="hardcard" style={{ display: 'grid', gap: 14 }}>
            <h2 className="section-title" style={{ margin: 0 }}>2. Planned metadata</h2>
            <div className="form-group">
              <label htmlFor="hashtags">Hashtags</label>
              <input id="hashtags" placeholder="#negosyo #ootd" {...metaField('hashtags')} />
              <span className="form-hint">Up to 5, separated by spaces or commas.</span>
            </div>
            <div className="form-group">
              <label htmlFor="keywords">Keywords</label>
              <input id="keywords" placeholder="small business, skincare routine" {...metaField('keywords')} />
              <span className="form-hint">Up to 5. Grok uses these, plus what is said and shown in the video, to write your caption.</span>
            </div>
            <div className="form-group">
              <label htmlFor="audio">Audio title</label>
              <input id="audio" placeholder="Name of the sound you will use" {...metaField('audioTitle')} />
            </div>
            <p className="form-hint">At least three hashtags, keywords or audio in total are needed for a score. Your video file is deleted after the text is extracted.</p>
            <button type="button" className="btn-primary btn-block" disabled={!file || busy} onClick={run}>
              {busy ? 'Working…' : 'Check this video'}
            </button>
          </section>
        </div>
      )}
    </>
  );
};

export default UploadPage;
