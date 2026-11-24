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

    sessionSecret:
      process.env.SESSION_SECRET ||
      createHmac('sha256', serviceKey).update('percepta:session-cookie-secret:v1').digest('hex'),

    devExposeOtp: process.env.DEV_EXPOSE_OTP === 'true' && process.env.NODE_ENV !== 'production',
  };
};

export const bcryptRounds = Number(process.env.BCRYPT_ROUNDS) || 10;
