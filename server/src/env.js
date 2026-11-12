// Central environment handling. getConfig() is only called by the server
// entrypoint (and anything that talks to Supabase), so unit tests can run
// without a .env file. Secrets are read from process.env only — never from
// Vite-style VITE_ vars, and never sent to the client.
import { createHmac } from 'node:crypto';

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env in the server folder and fill it in (never commit .env).`
    );
  }
  return value;
};

export const getConfig = () => {
  const serviceKey = required('SUPABASE_SERVICE_ROLE_KEY');
  const trendScorerApiKey = process.env.TREND_SCORER_API_KEY || null;
  if (trendScorerApiKey && trendScorerApiKey.length < 32) {
    throw new Error('TREND_SCORER_API_KEY must contain at least 32 characters.');
  }
  return {
    supabaseUrl: required('SUPABASE_URL'),
    supabaseServiceKey: serviceKey,
    trendScorerUrl: (process.env.TREND_SCORER_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
    trendScorerApiKey,
    port: Number(process.env.PORT) || 3001,
    sessionTtlHours: Number(process.env.SESSION_TTL_HOURS) || 72,
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    // Secret for signing session cookies. A dedicated SESSION_SECRET wins;
    // otherwise it is derived from the service key so no extra setup is
    // needed. Either way it never leaves the server.
    sessionSecret:
      process.env.SESSION_SECRET ||
      createHmac('sha256', serviceKey).update('percepta:session-cookie-secret:v1').digest('hex'),
    // OTP codes are exposed in API responses only in explicit dev mode.
    devExposeOtp: process.env.DEV_EXPOSE_OTP === 'true' && process.env.NODE_ENV !== 'production',
  };
};

// Lightweight read for code paths (like password hashing in tests) that
// must work without Supabase credentials configured.
export const bcryptRounds = Number(process.env.BCRYPT_ROUNDS) || 10;
