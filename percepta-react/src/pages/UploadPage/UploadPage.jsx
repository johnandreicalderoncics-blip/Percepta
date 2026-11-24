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
const TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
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
const GROUPS = [['hashtag', 'Hashtags to add'], ['keyword', 'Keywords to use'], ['audio', 'Audio to try']];

const readDuration = (file) =>
  new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => resolve(video.duration);
    video.onerror = () => resolve(null);
    video.src = URL.createObjectURL(file);
  });

const platformLabel = (id) => PLATFORMS.find((p) => p.id === id)?.label || id;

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
  const byCategory = { hashtag: [], keyword: [], audio: [] };
  for (const item of recommendation?.items || []) {
    const cat = String(item.category || '').toLowerCase();
    if (cat in byCategory && item.value) byCategory[cat].push(item.value);
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="hardcard">
        <div className="result-head">
          <div className="score-dial" style={{ '--v': score.score }} role="img" aria-label={`${name} Platform Fit Score ${score.score.toFixed(0)} percent`}>
            <div><strong>{score.score.toFixed(0)}%</strong><span>Fit score</span></div>
          </div>
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <span className="eyebrow">{name}</span>
              <h2 style={{ fontSize: 22, marginTop: 4 }}>{score.matched_elements} of {score.total_elements} elements match an active trend</h2>
            </div>
            <div className="bars">
              {score.category_scores.map((c) => (
                <div className="bar-row" key={c.category}>
                  <span style={{ textTransform: 'capitalize' }}>{c.category}</span>
                  <span className="track"><span className="fill" style={{ width: `${c.score}%`, display: 'block' }} /></span>
                  <span className="num">{c.matched_elements}/{c.total_elements}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="hardcard">
        <h2 className="section-title">Recommendations for {name}</h2>
        {!recommendation ? (
          <div className="status-banner is-bad" role="status">
            <span>Recommendations could not be generated{score.recommendation_error ? `: ${score.recommendation_error}` : '.'}</span>
            <button type="button" className="btn-secondary" onClick={() => onRetry(platformId)} disabled={busy}>Try again</button>
          </div>
        ) : (
          <>
            <div className="rec-grid">
              <div className="rec-block"><h4>Suggested title</h4><p>{recommendation.suggested_title}</p></div>
              <div className="rec-block"><h4>Suggested caption</h4><p>{recommendation.suggested_caption}</p></div>
              <div className="rec-block"><h4>Feedback</h4><p>{recommendation.feedback_text}</p></div>
            </div>
            <div className="rec-grid">
              {GROUPS.map(([key, label]) => (
                <div className="rec-block" key={key}>
                  <h4>{label}</h4>
                  {byCategory[key].length ? (
                    <div className="chip-list">{byCategory[key].map((v) => <span className="chip" key={v}>{key === 'hashtag' ? `#${v.replace(/^#/, '')}` : v}</span>)}</div>
                  ) : <p className="form-hint">No relevant active trend in this category.</p>}
                </div>
              ))}
            </div>
            <p className="form-hint" style={{ marginTop: 12 }}>Every suggested hashtag, keyword and audio is taken from the current active trend list for {name}.</p>
          </>
        )}
      </section>
    </div>
  );
};

const UploadPage = () => {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [dragging, setDragging] = useState(false);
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
    if (!TYPES.includes(picked.type)) return setError('Upload an MP4, MOV or WebM video.');
    if (picked.size > MAX_BYTES) return setError('Videos must be 100 MB or smaller.');
    const duration = await readDuration(picked);
    if (duration == null) return setError('This file could not be read as a video.');
    if (duration > MAX_SECONDS + 0.5) return setError(`Videos must be ${MAX_SECONDS} seconds or shorter (this one is ${Math.round(duration)} s).`);
    setFile(picked);
    setPreviewUrl(URL.createObjectURL(picked));
    videoIdRef.current = null;
    analysisRef.current = null;
  };

  const reset = () => {
    setFile(null);
    setPreviewUrl(null);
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
                <p className="form-hint">or <span className="link">choose a file</span>. MP4, MOV or WebM, 60 s and 100 MB max.</p>
                <input type="file" accept="video/mp4,video/quicktime,video/webm" className="file-input"
                  onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ''; }} />
              </label>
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
