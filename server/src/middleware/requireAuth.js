import { asyncHandler, safeUser } from '../http.js';
import { resolveSession } from '../auth/sessions.js';

// Gate for every protected endpoint: resolves the cookie session and exposes
// the safe user fields on req.user. Never trusts a client-supplied user id.
export const requireAuth = asyncHandler(async (req, _res, next) => {
  req.user = safeUser(await resolveSession(req));
  next();
});
