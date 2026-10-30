import express from 'express';
import cookieParser from 'cookie-parser';
import { getConfig } from './env.js';
import { ApiError } from './http.js';
import { originCheck } from './middleware/originCheck.js';
import authRoutes from './routes/auth.js';
import referenceRoutes from './routes/reference.js';
import trendsRoutes from './routes/trends.js';
import videosRoutes from './routes/videos.js';
import insightsRoutes from './routes/insights.js';
import adminRoutes from './routes/admin.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));

// The session cookie secret enables signed-cookie verification
// (req.signedCookies); it stays server-side and never reaches a response.
const config = getConfig();
app.use(cookieParser(config.sessionSecret));

// Every state-changing /api request must be same-origin (CSRF guard on top
// of the SameSite=Lax session cookie).
app.use('/api', originCheck);

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.use('/api/auth', authRoutes);
app.use('/api', referenceRoutes); // /api/platforms, /api/categories
app.use('/api/trends', trendsRoutes);
app.use('/api', insightsRoutes); // /api/recommendations, /api/dashboard
app.use('/api/videos', videosRoutes);
app.use('/api/admin', adminRoutes);

// Unknown API paths get JSON, not an HTML error page.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// Central error handler: ApiError keeps its status/message; everything else
// is logged server-side and reported generically (no stack traces out).
app.use((err, _req, res, _next) => {
  if (err instanceof ApiError) {
    return res
      .status(err.status)
      .json({ error: err.message, ...(err.details ? { details: err.details } : {}) });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON body.' });
  }
  console.error(err);
  res.status(500).json({ error: 'Internal server error.' });
});

// Validates env at boot — the process refuses to start without the required
// Supabase configuration.
app.listen(config.port, () => {
  console.log(`Percepta API listening on http://localhost:${config.port}`);
});
