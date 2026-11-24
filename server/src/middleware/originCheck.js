import { ApiError } from "../http.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const originCheck = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin || req.headers.referer;
  if (!origin) return next();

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
