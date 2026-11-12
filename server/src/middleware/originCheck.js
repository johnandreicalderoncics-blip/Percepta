import { ApiError } from "../http.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// CSRF defense layered on SameSite=Lax cookies: for state-changing requests,
// an Origin/Referer header (when the browser sends one) must match the Host
// the server was addressed by. Same-origin through the Vite dev proxy passes;
// cross-site form posts and fetches are rejected.
export const originCheck = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin || req.headers.referer;
  if (!origin) return next(); // non-browser clients (curl, tests)

  try {
    const allowedOrigin =
      process.env.ALLOWED_ORIGIN || `http://${req.headers.host}`;
    if (new URL(origin).origin !== new URL(allowedOrigin).origin) {
      return next(new ApiError(403, "Cross-origin request rejected."));
    }
  } catch {
    return next(new ApiError(403, "Invalid Origin header."));
  }
  next();
};
