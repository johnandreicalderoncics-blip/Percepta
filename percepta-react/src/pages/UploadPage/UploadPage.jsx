import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Icon from '../../components/Icon';
import {
  analyzeVideoFile,
  fetchUserRecommendations,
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
  { id: 'score', label: 'Comparing with active trends' },
  { id: 'recs', label: 'Writing recommendations' },
];
const EMPTY_META = { caption: '', hashtags: '', keywords: '', audioTitle: '' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const waitForRecommendation = async (videoId, since) => {
  for (let i = 0; i < 12; i += 1) {
    const all = await fetchUserRecommendations();
    const match = all.find(
      (e) => e.video?.video_id === videoId && new Date(e.computed_at).getTime() >= since - 5000
        && e.recommendation?.length
    );
    if (match) return match.recommendation[0];
    await sleep(2500);
  }
  return null;
};

const readDuration = (file) =>
  new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => resolve(video.duration);
    video.onerror = () => resolve(null);
    video.src = URL.createObjectURL(file);
  });

const ScoreResult = ({ result, recommendation, recsPending, onReset, onRescore, busy }) => {
  const platformName = PLATFORMS.find((p) => p.id === result.platform)?.label || result.platform;
  const items = recommendation?.items || [];
  const byCategory = { hashtag: [], keyword: [], audio: [] };
  for (const item of items) {
    const cat = item.trend?.category?.name?.toLowerCase();
    if (cat in byCategory && item.trend?.value) byCategory[cat].push(item.trend.value);
  }

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="hardcard">
        <div className="result-head">
          <div className="score-dial" style={{ '--v': result.score }} role="img" aria-label={`Platform Fit Score ${result.score.toFixed(0)} percent`}>
            <div><strong>{result.score.toFixed(0)}%</strong><span>Fit score</span></div>
          </div>
          <div style={{ display: 'grid', gap: 12 }}>
            <div>
              <span className="eyebrow">{platformName}</span>
              <h2 style={{ fontSize: 22, marginTop: 4 }}>{result.matched_elements} of {result.total_elements} elements match an active trend</h2>
            </div>
            <div className="bars">
              {result.category_scores.map((c) => (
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

      {result.analysis && (
        <section className="hardcard">
          <h2 className="section-title">What Percepta read from the video</h2>
          <div className="chip-list" style={{ marginBottom: 12 }}>
            <span className="chip neutral">Category: {result.analysis.content_category}</span>
            <span className="chip neutral">Sentiment: {result.analysis.sentiment}</span>
          </div>
          <div className="split-2">
            <div className="rec-block"><h4>Speech (Whisper)</h4><p className="extracted">{result.analysis.transcript || 'No speech detected.'}</p></div>
            <div className="rec-block"><h4>On-screen text (EasyOCR)</h4><p className="extracted">{result.analysis.onscreen_text || 'No on-screen text detected.'}</p></div>
          </div>
        </section>
      )}

      <section className="hardcard">
        <h2 className="section-title">Recommendations</h2>
        {recsPending ? (
          <div className="page-loading" style={{ padding: 16 }}><div className="spinner" />Grok is writing suggestions…</div>
        ) : !recommendation ? (
          <p className="empty-state">Recommendations are not ready yet. They will appear in your <Link to="/history">history</Link> once saved.</p>
        ) : (
          <>
            <div className="rec-grid">
              <div className="rec-block"><h4>Suggested title</h4><p>{recommendation.suggested_title}</p></div>
              <div className="rec-block"><h4>Suggested caption</h4><p>{recommendation.suggested_caption}</p></div>
              <div className="rec-block"><h4>Feedback</h4><p>{recommendation.feedback_text}</p></div>
            </div>
            <div className="rec-grid">
              {[['hashtag', 'Hashtags to add'], ['keyword', 'Keywords to use'], ['audio', 'Audio to try']].map(([key, label]) => (
                <div className="rec-block" key={key}>
                  <h4>{label}</h4>
                  {byCategory[key].length ? (
                    <div className="chip-list">{byCategory[key].map((v) => <span className="chip" key={v}>{key === 'hashtag' ? `#${v.replace(/^#/, '')}` : v}</span>)}</div>
                  ) : <p className="form-hint">No relevant active trend in this category.</p>}
                </div>
              ))}
            </div>
            <p className="form-hint" style={{ marginTop: 12 }}>Every suggested hashtag, keyword and audio is taken from the current active trend list for {platformName}.</p>
          </>
        )}
      </section>

      <div className="upload-actions">
        <button type="button" className="btn-secondary" onClick={onReset}>Check another video</button>
        <button type="button" className="btn-primary" onClick={onRescore} disabled={busy}>
          Score for {result.platform === 'tiktok' ? 'Instagram Reels' : 'TikTok'}
        </button>
      </div>
    </div>
  );
};

const UploadPage = () => {
  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [platform, setPlatform] = useState('tiktok');
  const [meta, setMeta] = useState(EMPTY_META);
  const [step, setStep] = useState(null);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [recsPending, setRecsPending] = useState(false);
  const videoIdRef = useRef(null);
  const analysisRef = useRef(null);
  const inputRef = useRef(null);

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
    setResult(null);
    setRecommendation(null);
    setMeta(EMPTY_META);
    setStep(null);
    videoIdRef.current = null;
    analysisRef.current = null;
  };

  const run = async (targetPlatform = platform) => {
    setError(null);
    setRecommendation(null);
    try {
      if (!videoIdRef.current) {
        setStep('save');
        videoIdRef.current = await saveVideo({ filename: file.name, ...meta });
      }
      if (!analysisRef.current) {
        setStep('extract');
        analysisRef.current = await analyzeVideoFile(videoIdRef.current, file);
      }
      setStep('score');
      const startedAt = Date.now();
      const score = await scoreVideo(videoIdRef.current, targetPlatform);
      setPlatform(targetPlatform);
      setResult({ ...score, analysis: analysisRef.current });
      setStep('recs');
      setRecsPending(true);
      setRecommendation(await waitForRecommendation(videoIdRef.current, startedAt).catch(() => null));
    } catch (err) {
      setError(toFriendlyError(err));
    } finally {
      setRecsPending(false);
      setStep(null);
    }
  };

  const busy = step !== null && step !== 'recs';
  const metaField = (key) => ({ value: meta[key], onChange: (e) => setMeta((m) => ({ ...m, [key]: e.target.value })), disabled: busy });

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">Check a video</h1>
          <p className="page-subtitle">Up to 60 seconds. Add the caption, hashtags and audio you plan to post with.</p>
        </div>
      </header>

      {error && (
        <div className="status-banner is-bad" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-error-close" aria-label="Dismiss" onClick={() => setError(null)}>×</button>
        </div>
      )}

      {result && !busy ? (
        <ScoreResult result={result} recommendation={recommendation} recsPending={recsPending} busy={busy || recsPending}
          onReset={reset} onRescore={() => run(result.platform === 'tiktok' ? 'instagram_reels' : 'tiktok')} />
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
                <input ref={inputRef} type="file" accept="video/mp4,video/quicktime,video/webm" className="file-input"
                  onChange={(e) => { pickFile(e.target.files[0]); e.target.value = ''; }} />
              </label>
            )}

            <div className="form-group">
              <span className="setting-label">Platform</span>
              <div className="segmented" role="group" aria-label="Platform">
                {PLATFORMS.map((p) => (
                  <button key={p.id} type="button" aria-pressed={platform === p.id} onClick={() => setPlatform(p.id)} disabled={busy}>{p.label}</button>
                ))}
              </div>
            </div>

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
              <label htmlFor="caption">Caption</label>
              <textarea id="caption" rows="3" maxLength={1000} {...metaField('caption')} />
            </div>
            <div className="form-group">
              <label htmlFor="hashtags">Hashtags</label>
              <input id="hashtags" placeholder="#negosyo #ootd" {...metaField('hashtags')} />
              <span className="form-hint">Up to 5, separated by spaces or commas.</span>
            </div>
            <div className="form-group">
              <label htmlFor="keywords">Keywords</label>
              <input id="keywords" placeholder="small business, skincare routine" {...metaField('keywords')} />
            </div>
            <div className="form-group">
              <label htmlFor="audio">Audio title</label>
              <input id="audio" placeholder="Name of the sound you will use" {...metaField('audioTitle')} />
            </div>
            <p className="form-hint">At least three hashtags, keywords or audio in total are needed for a score. Your video file is deleted after the text is extracted.</p>
            <button type="button" className="btn-primary btn-block" disabled={!file || busy} onClick={() => run()}>
              {busy ? 'Working…' : 'Check this video'}
            </button>
          </section>
        </div>
      )}
    </>
  );
};

export default UploadPage;
