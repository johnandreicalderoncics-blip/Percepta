import { getDb } from '../db.js';
import { getConfig } from '../env.js';
import { ApiError, statusErrorMessage } from '../http.js';

export const SESSION_COOKIE = 'percepta_session';

const encodePayload = (payload) =>
  Buffer.from(JSON.stringify(payload)).toString('base64url');

export { encodePayload };

export const decodePayload = (value) => {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const payload = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (
      !payload ||
      typeof payload !== 'object' ||
      typeof payload.user_id !== 'string' ||
      payload.user_id.length === 0 ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.exp)
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
};

export const issueSession = (res, userId) => {
  const { sessionTtlHours, cookieSecure } = getConfig();

  const maxAge = sessionTtlHours * 3_600_000;
  res.cookie(SESSION_COOKIE, encodePayload({ user_id: userId, exp: Date.now() + maxAge }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: cookieSecure,
    path: '/',
    maxAge,
    signed: true,
  });
};

export const resolveSession = async (req) => {
  const value = req.signedCookies?.[SESSION_COOKIE];
  if (!value) {
    throw new ApiError(401, 'Not signed in.');
  }

  const payload = decodePayload(value);
  if (!payload || payload.exp <= Date.now()) {
    throw new ApiError(401, 'Session invalid or expired. Please sign in again.');
  }

  const { data: rows, error } = await getDb()
    .from('user_account')
    .select('user_id, name, email, role, status, consent_at')
    .eq('user_id', payload.user_id)
    .limit(1);
  if (error) {
    throw new ApiError(500, `Session lookup failed: ${error.message}`);
  }

  const user = rows?.[0];
  if (!user) {
    throw new ApiError(401, 'Session invalid or expired. Please sign in again.');
  }
  if (user.status !== 'active') {
    throw new ApiError(403, statusErrorMessage(user.status));
  }
  return user;
};

export const destroySession = (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/', sameSite: 'lax', secure: getConfig().cookieSecure });
};
