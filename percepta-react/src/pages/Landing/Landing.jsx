import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AuthAside from '../../components/AuthAside';

const Landing = () => {
  const navigate = useNavigate();
  const { signIn, idleLogoutNotice } = useAuth();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    const { data, error: signInError } = await signIn(form.email, form.password);
    setLoading(false);
    if (signInError) {
      return setError(signInError);
    }
    navigate(data?.user?.role === 'admin' ? '/admin/overview' : '/dashboard');
  };

  const onChange = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  return (
    <div className="auth-split">
      <AuthAside />
      <main className="auth-main">
        <div className="auth-container">
          <div className="auth-card">
            <div>
              <h2 className="auth-title">Log in</h2>
              <p className="auth-subtitle">Use the email and password for your Percepta account.</p>
            </div>
            {idleLogoutNotice && <div className="status-banner" role="status">{idleLogoutNotice}</div>}
            {error && <div className="form-error" role="alert">{error}</div>}
            <form onSubmit={handleSubmit} className="auth-form">
              <div className="form-group">
                <label htmlFor="email">Email</label>
                <input type="email" id="email" name="email" autoComplete="email" value={form.email} onChange={onChange} required />
              </div>
              <div className="form-group">
                <label htmlFor="password">Password</label>
                <input type="password" id="password" name="password" autoComplete="current-password" value={form.password} onChange={onChange} required />
              </div>
              <Link to="/reset-password" className="forgot-link" style={{ justifySelf: 'start', fontSize: 14 }}>Forgot password?</Link>
              <button type="submit" className="btn-submit btn-block" disabled={loading}>
                {loading ? 'Logging in…' : 'Log in'}
              </button>
            </form>
            <p className="auth-switch">
              New to Percepta? <Link to="/register" className="auth-link">Create an account</Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};

export default Landing;
