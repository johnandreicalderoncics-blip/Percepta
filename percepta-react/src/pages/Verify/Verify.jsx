import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const Verify = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { verifyOtp } = useAuth();
  const email = location.state?.email || '';
  const devCode = location.state?.devCode || null;

  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState('');
  const [shownCode, setShownCode] = useState(devCode);

  const handleChange = (index, value) => {
    if (value.length > 1) return;

    const newOtp = [...otp];
    newOtp[index] = value;
    setOtp(newOtp);

    if (value && index < 5) {
      document.getElementById(`otp-${index + 1}`).focus();
    }
  };

  const handleKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      document.getElementById(`otp-${index - 1}`).focus();
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const otpCode = otp.join('');

    if (otpCode.length !== 6) {
      setError('Please enter the complete 6-digit code');
      return;
    }

    setError('');
    setLoading(true);

    try {
      const { data, error: authError } = await verifyOtp(email, otpCode);

      if (authError) {
        if (/pending/i.test(authError)) return navigate('/approval-pending');
        setError(authError);
      } else {
        navigate(data?.user?.role === 'admin' ? '/admin/overview' : '/dashboard');
      }
    } catch (err) {
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    setResending(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not send a new code.');
      if (data.devCode) setShownCode(data.devCode);
      setNotice('A new code is on its way. It expires in 10 minutes.');
    } catch (err) {
      setError(err.message);
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="verify-page">
      <div className="verify-container">
        <div className="verify-logo">
          <span className="logo-text">percepta<span className="logo-accent">.</span></span>
        </div>

        <div className="verify-card">
          <h2 className="verify-title">Check your email</h2>
          <p className="verify-subtitle">
            Enter the 6-digit code we sent to {email || 'your registered email'}
          </p>

          {shownCode && (
            <div className="status-banner" role="status">
              <span>Dev mode, no email provider: your code is <strong className="mono">{shownCode}</strong></span>
            </div>
          )}
          {notice && <div className="status-banner is-good" role="status"><span>{notice}</span></div>}

          {error && (
            <div className="form-error">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="verify-form">
            <div className="otp-inputs">
              {otp.map((digit, index) => (
                <input
                  key={index}
                  id={`otp-${index}`}
                  type="text"
                  maxLength="1"
                  value={digit}
                  onChange={(e) => handleChange(index, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  className="otp-input"
                  required
                />
              ))}
            </div>

            <button type="submit" className="btn-verify btn-block" disabled={loading}>
              {loading ? 'Verifying…' : 'Verify and continue'}
            </button>
          </form>

          <p className="resend-text">
            Didn't receive the code? <button type="button" className="link" onClick={handleResend} disabled={resending || !email}>
              {resending ? 'Sending…' : 'Send a new code'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Verify;