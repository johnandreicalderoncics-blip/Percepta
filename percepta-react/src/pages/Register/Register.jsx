import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AuthAside from '../../components/AuthAside';

const Register = () => {
  const navigate = useNavigate();
  const { signUp } = useAuth();
  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: ''
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [consent, setConsent] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (formData.password !== formData.confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    if (formData.password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    if (!/.*[A-Z].*/.test(formData.password)) {
      setError('Password must contain at least one uppercase letter');
      return;
    }

    if (!/.*[a-z].*/.test(formData.password)) {
      setError('Password must contain at least one lowercase letter');
      return;
    }

    if (!/.*\d.*/.test(formData.password)) {
      setError('Password must contain at least one number');
      return;
    }

    setLoading(true);

    try {
      const { data: authData, error: authError } = await signUp(
        formData.email,
        formData.password,
        formData.fullName,
        consent
      );

      if (authError) {
        setError(authError);
      } else {

        navigate('/verify', {
          state: {
            email: authData?.email || formData.email,
            devCode: authData?.devCode || null,
            codeExpiresAt: authData?.codeExpiresAt,
            resendAvailableAt: authData?.resendAvailableAt,
            registrationExpiresAt: authData?.registrationExpiresAt,
          }
        });
      }
    } catch (err) {
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleChange = (e) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  return (
    <div className="auth-split">
      <AuthAside />
      <main className="auth-main">
        <div className="auth-container">
          <div className="auth-card">
            <div>
              <h2 className="auth-title">Create an account</h2>
              <p className="auth-subtitle">We email you a 6-digit code to confirm the address.</p>
            </div>
            {error && <div className="form-error" role="alert">{error}</div>}
            <form onSubmit={handleSubmit} className="auth-form">
              <div className="form-group">
                <label htmlFor="fullName">Full name</label>
                <input type="text" id="fullName" name="fullName" autoComplete="name" value={formData.fullName} onChange={handleChange} required />
              </div>
              <div className="form-group">
                <label htmlFor="email">Email</label>
                <input type="email" id="email" name="email" autoComplete="email" value={formData.email} onChange={handleChange} required />
              </div>
              <div className="form-group">
                <label htmlFor="password">Password</label>
                <input type="password" id="password" name="password" autoComplete="new-password" value={formData.password} onChange={handleChange} required minLength="8" aria-describedby="pw-hint" />
                <span id="pw-hint" className="form-hint">At least 8 characters with an uppercase letter, a lowercase letter and a number.</span>
              </div>
              <div className="form-group">
                <label htmlFor="confirmPassword">Confirm password</label>
                <input type="password" id="confirmPassword" name="confirmPassword" autoComplete="new-password" value={formData.confirmPassword} onChange={handleChange} required />
              </div>
              <div className="privacy-notice" id="privacy-notice" tabIndex={0} aria-label="Privacy notice">
                <strong>Privacy notice (Data Privacy Act of 2012, RA 10173)</strong>
                <p>Percepta stores your name, email and a hash of your password. Videos you upload are processed to extract speech and on-screen text, then deleted; only the extracted text, scores, recommendations and a small thumbnail are kept in your history.</p>
                <p>You can delete your analyses and your account at any time from Account settings. Data is used only to run Percepta and for the capstone evaluation.</p>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} required aria-describedby="privacy-notice" />
                <span>I have read the privacy notice and consent to Percepta processing my data as described.</span>
              </label>
              <button type="submit" className="btn-submit btn-block" disabled={loading || !consent}>
                {loading ? 'Creating account…' : 'Create account'}
              </button>
            </form>
            <p className="auth-switch">
              Already have an account? <Link to="/" className="auth-link">Log in</Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Register;
