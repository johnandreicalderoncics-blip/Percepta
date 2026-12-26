import { useEffect, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

const remainingSeconds = (expiresAt, now) => {
  if (!expiresAt) return null;
  const remaining = Date.parse(expiresAt) - now;
  return Number.isFinite(remaining) ? Math.max(0, Math.ceil(remaining / 1000)) : null;
};

const formatCountdown = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
};

const formatWindow = (seconds) => {
  if (seconds <= 0) return 'expired';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m ${seconds % 60}s`;
};

const Verify = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { verifyOtp } = useAuth();
  const email = location.state?.email || '';
  const devCode = location.state?.devCode || null;

  const [now, setNow] = useState(Date.now);
  const [codeExpiresAt, setCodeExpiresAt] = useState(location.state?.codeExpiresAt || null);
  const [resendAvailableAt, setResendAvailableAt] = useState(location.state?.resendAvailableAt || null);
  const [registrationExpiresAt, setRegistrationExpiresAt] = useState(location.state?.registrationExpiresAt || null);
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState('');
  const [shownCode, setShownCode] = useState(devCode);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const codeSecondsLeft = remainingSeconds(codeExpiresAt, now);
  const resendSecondsLeft = remainingSeconds(resendAvailableAt, now);
  const registrationSecondsLeft = remainingSeconds(registrationExpiresAt, now);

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
    } catch {
      setError('An unexpected error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (
      resending ||
      !email ||
      (resendSecondsLeft !== null && resendSecondsLeft > 0) ||
      registrationSecondsLeft === 0
    ) {
      return;
    }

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
      if (!response.ok) {
        if (data.details?.resendAvailableAt) {
          setResendAvailableAt(data.details.resendAvailableAt);
        }
        throw new Error(data.error || 'Could not send a new code.');
      }
      if (data.devCode) setShownCode(data.devCode);
      if (data.codeExpiresAt) setCodeExpiresAt(data.codeExpiresAt);
      if (data.resendAvailableAt) setResendAvailableAt(data.resendAvailableAt);
      if (data.registrationExpiresAt) setRegistrationExpiresAt(data.registrationExpiresAt);
      setOtp(['', '', '', '', '', '']);
      setNotice('A new verification code was sent. The previous code no longer works.');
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

          <div className="verify-timers" aria-live="off">
            {codeSecondsLeft !== null && (
              <p>
                Code expires in
                <strong role="timer">
                  {codeSecondsLeft > 0 ? formatCountdown(codeSecondsLeft) : 'Expired'}
                </strong>
              </p>
            )}
            {resendSecondsLeft !== null && (
              <p>
                {resendSecondsLeft > 0 ? 'Resend available in' : 'You can resend now'}
                {resendSecondsLeft > 0 && (
                  <strong role="timer">{formatCountdown(resendSecondsLeft)}</strong>
                )}
              </p>
            )}
            {registrationSecondsLeft !== null && (
              <p>
                Signup window
                <strong role="timer">{formatWindow(registrationSecondsLeft)}</strong>
              </p>
            )}
          </div>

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

            <button
              type="submit"
              className="btn-verify btn-block"
              disabled={loading || codeSecondsLeft === 0 || registrationSecondsLeft === 0}
            >
              {loading ? 'Verifying…' : 'Verify and continue'}
            </button>
          </form>

          <p className="resend-text">
            Didn't receive the code? <button
              type="button"
              className="link"
              onClick={handleResend}
              disabled={
                resending ||
                !email ||
                (resendSecondsLeft !== null && resendSecondsLeft > 0) ||
                registrationSecondsLeft === 0
              }
            >
              {resending
                ? 'Sending…'
                : registrationSecondsLeft === 0
                  ? 'Registration expired'
                  : resendSecondsLeft > 0
                    ? `Resend in ${formatCountdown(resendSecondsLeft)}`
                    : 'Send a new code'}
            </button>
          </p>
          {registrationSecondsLeft === 0 && (
            <Link to="/register" className="auth-link">Start a new registration</Link>
          )}
        </div>
      </div>
    </div>
  );
};

export default Verify;