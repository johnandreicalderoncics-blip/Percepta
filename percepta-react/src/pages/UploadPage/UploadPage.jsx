import { useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { saveVideo, scoreVideo, toFriendlyError } from '../../lib/api';
import '../../styles/pages.css';

const UploadPage = () => {
  const { user } = useAuth();
  const [uploadedVideo, setUploadedVideo] = useState(null);
  const [analysisResult, setAnalysisResult] = useState(null);
  const [platform, setPlatform] = useState('tiktok');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [metadata, setMetadata] = useState({
    caption: '',
    hashtags: '',
    keywords: '',
    audioTitle: ''
  });
  // Database persistence state for the current file: 'idle' | 'saving' | 'saved' | 'error'
  const [saveState, setSaveState] = useState('idle');
  const [saveError, setSaveError] = useState(null);
  const savedVideoIdRef = useRef(null);

  // Get user name from account or email
  const userName = user?.name || user?.email?.split('@')[0] || 'User';

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      const extension = file.name.split('.').pop()?.toLowerCase();
      if (!['mp4', 'mov'].includes(extension) || !['video/mp4', 'video/quicktime'].includes(file.type)) {
        setError('Please upload an MP4 or MOV video file.');
        return;
      }

      if (file.size > 100 * 1024 * 1024) {
        setError('Video files must be 100 MB or smaller.');
        return;
      }

      setUploadedVideo(file);
      setAnalysisResult(null);
      setError(null);
      setSaveState('idle');
      setSaveError(null);
      savedVideoIdRef.current = null;
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(video.src);
        if (video.duration > 60) {
          setUploadedVideo(null);
          setError('Video duration must be 60 seconds or less.');
        }
      };
      video.onerror = () => {
        URL.revokeObjectURL(video.src);
        setError('The selected video could not be read. Please try another file.');
        setUploadedVideo(null);
      };
      video.src = URL.createObjectURL(file);
    }
  };

  const analyzeVideo = async (file) => {
    setLoading(true);
    setError(null);

    try {
      if (!savedVideoIdRef.current) {
        setSaveState('saving');
        setSaveError(null);
        try {
          if (!user) {
            throw new Error('You must be signed in to save an analysis.');
          }
          const videoId = await saveVideo({
            filename: file.name,
            caption: metadata.caption,
            hashtags: metadata.hashtags,
            keywords: metadata.keywords,
            audioTitle: metadata.audioTitle,
          });
          savedVideoIdRef.current = videoId;
          setSaveState('saved');
        } catch (saveErr) {
          setSaveState('error');
          setSaveError(toFriendlyError(saveErr));
          throw saveErr;
        }
      }
      const score = await scoreVideo(savedVideoIdRef.current, platform);
      setAnalysisResult({
        videoTitle: file.name.replace(/\.[^/.]+$/, ''),
        uploadDate: new Date().toLocaleDateString('en-US', {
          year: 'numeric',
          month: 'long',
          day: 'numeric',
        }),
        ...score,
      });
    } catch (analysisError) {
      setError(toFriendlyError(analysisError));
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    if (uploadedVideo) {
      analyzeVideo(uploadedVideo);
    }
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">Upload & Analyze Video</h1>
          <p className="page-subtitle">Get trend analysis for TikTok and Instagram Reels, {userName}</p>
        </div>
      </header>

      {error && (
        <div className="status-banner">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="btn-error-close" aria-label="Dismiss">×</button>
        </div>
      )}

      <section className="metadata-card hardcard">
        <div className="metadata-card-heading">
          <div>
            <h2 className="section-title">Content metadata</h2>
            <p className="page-subtitle">Add the details you plan to publish with this video.</p>
            <p className="page-subtitle">The video file is checked in your browser; only its metadata is sent for scoring.</p>
          </div>
          <span className="mono metadata-required">OPTIONAL</span>
        </div>
        <div className="metadata-grid">
          <div className="form-group">
            <label htmlFor="target-platform">Platform to evaluate</label>
            <select
              id="target-platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value)}
            >
              <option value="tiktok">TikTok</option>
              <option value="instagram_reels">Instagram Reels</option>
            </select>
          </div>
          <div className="form-group">
            <label htmlFor="planned-caption">Planned caption</label>
            <textarea
              id="planned-caption"
              value={metadata.caption}
              onChange={(e) => setMetadata(prev => ({ ...prev, caption: e.target.value }))}
              placeholder="Write the caption you plan to publish"
              rows="3"
            />
          </div>
          <div className="form-group">
            <label htmlFor="planned-hashtags">Hashtags</label>
            <input
              id="planned-hashtags"
              value={metadata.hashtags}
              onChange={(e) => setMetadata(prev => ({ ...prev, hashtags: e.target.value }))}
              placeholder="#creator #tutorial"
            />
          </div>
          <div className="form-group">
            <label htmlFor="planned-keywords">Keywords</label>
            <input
              id="planned-keywords"
              value={metadata.keywords}
              onChange={(e) => setMetadata(prev => ({ ...prev, keywords: e.target.value }))}
              placeholder="tutorial, behind the scenes"
            />
          </div>
          <div className="form-group">
            <label htmlFor="audio-title">Audio title</label>
            <input
              id="audio-title"
              value={metadata.audioTitle}
              onChange={(e) => setMetadata(prev => ({ ...prev, audioTitle: e.target.value }))}
              placeholder="Audio or sound title"
            />
          </div>
        </div>
      </section>

      {loading && !analysisResult ? (
        <div className="upload-loading">
          <div className="loading-spinner"></div>
          <p>Analyzing your video...</p>
        </div>
      ) : analysisResult ? (
        <div className="results-container">
          <section className="results-header">
            <h2>Analysis Results for "{analysisResult.videoTitle}"</h2>
            <p className="results-date mono">Analyzed on {analysisResult.uploadDate}</p>
            <p className="results-note">
              Metadata-based score against the selected platform's active trends.
            </p>
          </section>

          {saveState === 'saving' && (
            <div className="status-banner"><span>Saving to database...</span></div>
          )}
          {saveState === 'saved' && (
            <div className="status-banner"><span>Saved to database ✓</span></div>
          )}
          {saveState === 'error' && (
            <div className="status-banner">
              <span>Not saved to database: {saveError}</span>
              <button onClick={() => setSaveState('idle')} className="btn-error-close" aria-label="Dismiss">×</button>
            </div>
          )}

          <div className="platform-scores">
            <div className="platform-score">
              <div className="platform-info">
                <span className="platform-name">
                  {analysisResult.platform === 'instagram_reels' ? 'Instagram Reels' : 'TikTok'}
                </span>
              </div>
              <div className="score-circle">
                <div className="score-value">{analysisResult.score.toFixed(1)}</div>
              </div>
              <div className="score-label">Platform Fit Score</div>
              <p>{analysisResult.matched_elements} of {analysisResult.total_elements} metadata elements matched</p>
              <dl className="score-breakdown">
                {analysisResult.category_scores.map((item) => (
                  <div key={item.category}>
                    <dt>{item.category}</dt>
                    <dd>{item.score.toFixed(1)}% ({item.matched_elements}/{item.total_elements})</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <div className="upload-actions">
            <button onClick={() => {
              setUploadedVideo(null);
              setAnalysisResult(null);
              setSaveState('idle');
              setSaveError(null);
              savedVideoIdRef.current = null;
            }} className="btn-secondary">
              Upload Another Video
            </button>
            <button onClick={handleRetry} className="btn-primary" disabled={loading}>
              {loading ? 'Scoring...' : 'Re-score'}
            </button>
          </div>
        </div>
      ) : uploadedVideo ? (
        <div className="upload-preview">
          <div className="upload-info">
            <h3>Selected File</h3>
            <p>{uploadedVideo.name}</p>
            <p className="mono">{Math.round(uploadedVideo.size / 1024 / 1024 * 10) / 10} MB</p>
            <p className="mono">{uploadedVideo.type}</p>
          </div>
          <div className="upload-actions">
            <button onClick={() => {
              setUploadedVideo(null);
              setSaveState('idle');
              setSaveError(null);
              savedVideoIdRef.current = null;
            }} className="btn-secondary">
              Remove File
            </button>
            <button onClick={handleRetry} className="btn-primary btn-arrow" disabled={loading}>
              {loading ? 'Scoring...' : 'Analyze Metadata'}
            </button>
          </div>
        </div>
      ) : (
        <label className="upload-area">
          <h3>Drag & drop your video here</h3>
          <p>or click to select a file</p>
          <input
            type="file"
            accept="video/*"
            className="file-input"
            onChange={handleFileUpload}
          />
          <p className="upload-hint">Supported formats: MP4, MOV (Max 100MB)</p>
        </label>
      )}
    </>
  );
};

export default UploadPage;
