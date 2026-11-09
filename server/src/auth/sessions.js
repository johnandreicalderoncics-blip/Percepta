import { getDb } from '../db.js';
import { getConfig } from '../env.js';
import { ApiError, statusErrorMessage } from '../http.js';

export const SESSION_COOKIE = 'percepta_session';

// The session lives entirely in a signed cookie: base64url(JSON) of the
// minimal identity/expiration payload, HMAC-verified by cookie-parser using
// the server-side secret (see env.js). Nothing is written to auth_token —
// its purpose constraint covers only the OTP flows. The payload is
// integrity-protected but not encrypted; it holds no secrets.
const encodePayload = (payload) =>
  Buffer.from(JSON.stringify(payload)).toString('base64url');

export { encodePayload };

// Returns the payload object, or null for malformed/tampered-trust input.
// Signature verification itself happens in cookieParser (req.signedCookies).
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

// Sets the signed session cookie. No database writes — logout is clearing
// the cookie and the expiry is enforced on every request.
export const issueSession = (res, userId) => {
  const { sessionTtlHours, cookieSecure } = getConfig();
  const maxAge = sessionTtlHours * 3_600_000;
  res.cookie(SESSION_COOKIE, encodePayload({ user_id: userId, exp: Date.now() + maxAge }), {
    httpOnly: true,
    sameSite: 'none',
    secure: true, // cookieSecure is true in production, false in dev; sameSite: 'none' requires secure
    path: '/',
    maxAge,
    signed: true,
  });
};

// Resolves the signed cookie to the signed-in user's account. Throws 401/403
// when the cookie is missing or tampered, the expiry has passed, or the
// account is not active (status is re-checked live on every request).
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

// Clears the session cookie. Idempotent: signing out without a valid session
// still succeeds.
export const destroySession = (_req, res) => {
  res.clearCookie(SESSION_COOKIE, { path: '/' });
};
