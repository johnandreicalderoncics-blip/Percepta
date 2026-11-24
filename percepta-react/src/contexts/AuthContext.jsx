import { createContext, useContext, useEffect, useState } from 'react';

const AuthContext = createContext({});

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
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {

    const initSession = async () => {
      try {
        const data = await authFetch('/me', { method: 'GET' });
        setUser(data.user);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    };

    initSession();
  }, []);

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

  const signOut = async () => {
    setLoading(true);
    try {
      await authFetch('/logout');
      setUser(null);
      setSession(null);
      return { data: { ok: true }, error: null };
    } catch (error) {
      console.error('Error signing out:', error);
      return { data: null, error: error.message };
    } finally {
      setLoading(false);
    }
  };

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
