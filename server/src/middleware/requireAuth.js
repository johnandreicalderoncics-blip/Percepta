import { asyncHandler, safeUser } from '../http.js';
import { resolveSession } from '../auth/sessions.js';

export const requireAuth = asyncHandler(async (req, _res, next) => {
  req.user = safeUser(await resolveSession(req));
  next();
});
