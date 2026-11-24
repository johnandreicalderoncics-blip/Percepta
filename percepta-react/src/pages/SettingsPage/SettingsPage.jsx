import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { deleteUserVideos, toFriendlyError } from '../../lib/api';

const ConfirmModal = ({ title, body, confirmLabel, busy, onConfirm, onCancel }) => (
  <div className="modal-backdrop" onClick={onCancel}>
    <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h3 id="confirm-title">{title}</h3>
        <button type="button" className="btn-close" aria-label="Close" onClick={onCancel}>×</button>
      </div>
      <div className="modal-body">
        <p>{body}</p>
        <div className="modal-form-actions">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="btn-danger" onClick={onConfirm} disabled={busy}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </div>
    </div>
  </div>
);

const SettingsPage = () => {
  const { user } = useAuth();
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const deleteAnalyses = async () => {
    setBusy(true);
    try {
      const n = await deleteUserVideos();
      setMessage({ ok: true, text: `Deleted ${n} analysis${n === 1 ? '' : 'es'}.` });
    } catch (err) {
      setMessage({ ok: false, text: toFriendlyError(err) });
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const deleteAccount = async () => {
    setBusy(true);
    try {
      const response = await fetch('/api/auth/account', { method: 'DELETE', credentials: 'include' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not delete your account.');
      window.location.assign('/');
    } catch (err) {
      setMessage({ ok: false, text: err.message });
      setBusy(false);
      setConfirm(null);
    }
  };

  return (
    <>
      <header className="page-header">
        <div>
          <h1 className="page-title">Account</h1>
          <p className="page-subtitle">Your details and your data.</p>
        </div>
      </header>

      {message && (
        <div className={`status-banner ${message.ok ? 'is-good' : 'is-bad'}`} role="status">
          <span>{message.text}</span>
          <button type="button" className="btn-error-close" aria-label="Dismiss" onClick={() => setMessage(null)}>×</button>
        </div>
      )}

      <div className="settings-container">
        <section className="settings-section">
          <h2 className="section-title">Details</h2>
          <div className="settings-group">
            <div className="setting-item"><span className="setting-label">Name</span><span className="setting-value">{user?.name || '—'}</span></div>
            <div className="setting-item"><span className="setting-label">Email</span><span className="setting-value mono">{user?.email}</span></div>
            <div className="setting-item"><span className="setting-label">Role</span><span className="pill">{user?.role}</span></div>
            <div className="setting-item"><span className="setting-label">Privacy consent</span>
              <span className="setting-value">{user?.consent_at ? new Date(user.consent_at).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—'}</span></div>
          </div>
          <p className="form-hint" style={{ marginTop: 12 }}>To change your password, log out and use “Forgot password?”.</p>
        </section>

        <section className="settings-section">
          <h2 className="section-title">Your data</h2>
          <p className="section-description" style={{ marginBottom: 14 }}>
            Percepta keeps the text extracted from your videos, their scores, recommendations and a thumbnail. Uploaded video files are not kept.
          </p>
          <div className="settings-actions">
            <button type="button" className="btn-secondary" onClick={() => setConfirm('analyses')}>Delete all analyses</button>
            <button type="button" className="btn-danger" onClick={() => setConfirm('account')} disabled={user?.role === 'admin'}
              title={user?.role === 'admin' ? 'Administrators cannot delete their own account' : undefined}>
              Delete my account
            </button>
          </div>
        </section>
      </div>

      {confirm === 'analyses' && (
        <ConfirmModal title="Delete all analyses?" body="Every saved video analysis, score and recommendation will be removed. This cannot be undone."
          confirmLabel="Delete analyses" busy={busy} onConfirm={deleteAnalyses} onCancel={() => setConfirm(null)} />
      )}
      {confirm === 'account' && (
        <ConfirmModal title="Delete your account?" body="Your account and all of its analyses will be permanently deleted and you will be logged out."
          confirmLabel="Delete account" busy={busy} onConfirm={deleteAccount} onCancel={() => setConfirm(null)} />
      )}
    </>
  );
};

export default SettingsPage;
