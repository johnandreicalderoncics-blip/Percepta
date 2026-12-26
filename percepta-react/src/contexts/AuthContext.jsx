import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

const AuthContext = createContext({});
const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000;
const ACTIVITY_CHANNEL_NAME = 'percepta-session-activity';

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

const authFetch = async (path, { method = 'POST', body } = {}) => {
  const response = await fetch(`/api/auth${path}`, {
    method,
    credentials: 'include',
    ...(body !== undefined
      ? {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
};

export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();
  const sessionInitStarted = useRef(false);
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionNotice, setSessionNotice] = useState('');

  useEffect(() => {
    if (sessionInitStarted.current) return;
    sessionInitStarted.current = true;

    const initSession = async () => {
      try {
        const navigationType = window.performance
          ?.getEntriesByType?.('navigation')?.[0]?.type;
        if (navigationType === 'reload') {
          try {
            await authFetch('/logout');
            setSessionNotice('You were returned to the login page after refreshing.');
          } catch (error) {
            console.error('Could not clear the session after page refresh:', error);
            setSessionNotice(
              'You were returned to the login page after refreshing, but the server could not confirm sign-out.'
            );
          }
          setUser(null);
          navigate('/', { replace: true });
          return;
        }

        const data = await authFetch('/me', { method: 'GET' });
        setUser(data.user);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initSession();
  }, [navigate]);

  const signUp = async (email, password, fullName, consent) => {
    setLoading(true);
    try {
      const data = await authFetch('/register', {
        body: { email, name: fullName, password, consent: consent === true },
      });
      return { data, error: null };
    } catch (error) {
      console.error('Error signing up:', error);
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const signIn = async (email, password) => {
    setSessionNotice('');
    setLoading(true);
    try {
      const data = await authFetch('/login', { body: { email, password } });
      setUser(data.user);
      return { data, error: null };
    } catch (error) {
      console.error('Error signing in:', error);
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const signOut = useCallback(async ({ reason } = {}) => {
    setLoading(true);
    if (reason !== 'idle') setSessionNotice('');
    try {
      await authFetch('/logout');
      setUser(null);
      setSession(null);
      if (reason === 'idle') {
        setSessionNotice('You were signed out after 5 minutes of inactivity.');
      }
      return { data: { ok: true }, error: null };
    } catch (error) {
      console.error('Error signing out:', error);
      if (reason === 'idle') {
        setUser(null);
        setSession(null);
        setSessionNotice(
          'Your session timed out after inactivity, but the server could not confirm sign-out. Please refresh if you still appear signed in.'
        );
      }
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return undefined;

    let lastActivityAt = Date.now();
    let lastBroadcastAt = 0;
    let timeoutId;
    const activityChannel = typeof BroadcastChannel === 'undefined'
      ? null
      : new BroadcastChannel(ACTIVITY_CHANNEL_NAME);

    const scheduleLogout = () => {
      window.clearTimeout(timeoutId);
      const remaining = INACTIVITY_TIMEOUT_MS - (Date.now() - lastActivityAt);
      timeoutId = window.setTimeout(() => {
        if (Date.now() - lastActivityAt >= INACTIVITY_TIMEOUT_MS) {
          void signOut({ reason: 'idle' });
        } else {
          scheduleLogout();
        }
      }, Math.max(0, remaining));
    };

    const recordActivity = () => {
      lastActivityAt = Date.now();
      scheduleLogout();

      if (activityChannel && lastActivityAt - lastBroadcastAt >= 1000) {
        activityChannel.postMessage(lastActivityAt);
        lastBroadcastAt = lastActivityAt;
      }
    };

    const syncActivity = (event) => {
      if (Number.isFinite(event.data) && event.data > lastActivityAt) {
        lastActivityAt = event.data;
        scheduleLogout();
      }
    };

    const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel'];
    activityEvents.forEach((eventName) => {
      window.addEventListener(eventName, recordActivity, { passive: true });
    });
    if (activityChannel) activityChannel.addEventListener('message', syncActivity);
    scheduleLogout();

    return () => {
      window.clearTimeout(timeoutId);
      activityEvents.forEach((eventName) => {
        window.removeEventListener(eventName, recordActivity);
      });
      if (activityChannel) {
        activityChannel.removeEventListener('message', syncActivity);
        activityChannel.close();
      }
    };
  }, [user, signOut]);

  const resetPassword = async (email) => {
    setLoading(true);
    try {
      const data = await authFetch('/reset-request', { body: { email } });
      return { data, error: null };
    } catch (error) {
      console.error('Error resetting password:', error);
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const updatePassword = async (_newPassword) => {
    const error = 'Password update requires old password verification - please use reset password flow instead';
    return { data: null, error };
  };

  const verifyOtp = async (email, token) => {
    setLoading(true);
    try {
      const data = await authFetch('/verify', { body: { email, token } });
      setUser(data.user);
      return { data, error: null };
    } catch (error) {
      console.error('Error verifying OTP:', error);
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  };

  const isAdmin = () => {
    return user?.role === 'admin';
  };

  const value = {
    user,
    session,
    loading,
    sessionNotice,
    signUp,
    signIn,
    signOut,
    resetPassword,
    updatePassword,
    verifyOtp,
    isAdmin,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
