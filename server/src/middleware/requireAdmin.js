import { ApiError } from '../http.js';

// Must run after requireAuth. Only admins pass.
export const requireAdmin = (req, _res, next) => {
  if (req.user?.role !== 'admin') {
    return next(new ApiError(403, 'Administrator access required.'));
  }
  next();
};
