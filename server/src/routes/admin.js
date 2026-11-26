import { Router } from 'express';
import { getDb } from '../db.js';
import { getConfig } from '../env.js';
import { ENGINE_HEADERS } from '../trendScorer.js';
import {
  ApiError,
  DEFAULT_STATUS,
  DEFAULT_ROLE,
  validateStatus,
  USER_ROLES,
  asyncHandler,
  isUuid,
  validateEmail,
  validateName,
  validatePassword,
} from '../http.js';
import { hashPassword } from '../auth/passwords.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

const ADMIN_USER_COLUMNS = 'user_id, name, email, role, status, consent_at';

const requireUuidParam = (value, label) => {
  if (!isUuid(value)) throw new ApiError(400, `Invalid ${label} id.`);
  return value;
};

router.get(
  '/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const { data, error } = await getDb()
      .from('user_account')
      .select(ADMIN_USER_COLUMNS)
      .order('email', { ascending: true });
    if (error) throw new ApiError(500, `Failed to load users: ${error.message}`);
    res.json({ users: data });
  })
);

router.post(
  '/users',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const name = validateName(req.body?.name ?? req.body?.full_name);
    const email = validateEmail(req.body?.email);
    const password = validatePassword(req.body?.password);
    const role = USER_ROLES.includes(req.body?.role) ? req.body.role : DEFAULT_ROLE;

    const { data: existing, error: existingError } = await getDb()
      .from('user_account')
      .select('user_id')
      .eq('email', email)
      .limit(1);
    if (existingError) throw new ApiError(500, `Failed to create user: ${existingError.message}`);
    if (existing?.length) throw new ApiError(409, 'An account with this email already exists.');

    const password_hash = await hashPassword(password);
    const { data: user, error } = await getDb()
      .from('user_account')
      .insert({ name, email, password_hash, role, status: DEFAULT_STATUS, consent_at: new Date().toISOString() })
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) throw new ApiError(500, `Failed to create user: ${error.message}`);
    res.status(201).json({ user });
  })
);

router.patch(
  '/users/:userId',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = requireUuidParam(req.params.userId, 'user');

    const updates = {};
    if (req.body?.name !== undefined) updates.name = validateName(req.body.name);
    if (req.body?.role !== undefined) {
      if (!USER_ROLES.includes(req.body.role)) throw new ApiError(400, 'Invalid role.');
      updates.role = req.body.role;
    }
    if (req.body?.status !== undefined) {
      if (userId === req.user.user_id) {
        throw new ApiError(400, 'Cannot modify your own account status.');
      }
      updates.status = validateStatus(req.body.status);
    }
    if (Object.keys(updates).length === 0) {
      throw new ApiError(400, 'Provide at least one of: name, role, status.');
    }

    const { data: user, error } = await getDb()
      .from('user_account')
      .update(updates)
      .eq('user_id', userId)
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) {
      throw new ApiError(error.code === 'PGRST116' ? 404 : 500, `Failed to update user: ${error.message}`);
    }
    res.json({ user });
  })
);

router.delete(
  '/users/:userId',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const userId = requireUuidParam(req.params.userId, 'user');
    if (userId === req.user.user_id) {
      throw new ApiError(400, 'Cannot delete your own account.');
    }
    const db = getDb();

    const { error: tokenError } = await db.from('auth_token').delete().eq('user_id', userId);
    if (tokenError) throw new ApiError(500, `Failed to remove user tokens: ${tokenError.message}`);

    const { data: user, error } = await db
      .from('user_account')
      .delete()
      .eq('user_id', userId)
      .select(ADMIN_USER_COLUMNS)
      .single();
    if (error) {
      const status = error.code === '23503' ? 409 : error.code === 'PGRST116' ? 404 : 500;
      throw new ApiError(
        status,
        status === 409
          ? 'Cannot delete this user: they still have videos or other records referencing them.'
          : `Failed to delete user: ${error.message}`
      );
    }
    res.json({ deleted: true, user });
  })
);

router.post(
  '/trends/refresh',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const { trendScorerUrl, trendScorerApiKey } = getConfig();
    if (!trendScorerApiKey) throw new ApiError(503, 'The trend engine is not configured.');
    let response;
    try {
      response = await fetch(`${trendScorerUrl}/collect`, {
        method: 'POST',
        headers: { ...ENGINE_HEADERS, 'X-API-Key': trendScorerApiKey },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ApiError(503, 'The trend engine could not be reached.');
    }
    if (response.status === 409) throw new ApiError(409, 'A collection run is already in progress.');
    if (!response.ok) throw new ApiError(502, 'The trend engine refused the refresh request.');
    res.status(202).json({ started: true });
  })
);

router.get(
  '/health',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const { trendScorerUrl } = getConfig();
    const started = Date.now();
    const { error: dbError } = await getDb().from('platform').select('platform_id').limit(1);
    const dbMs = Date.now() - started;
    let engine = { ok: false };
    try {
      const t = Date.now();
      const r = await fetch(`${trendScorerUrl}/healthz`, { headers: ENGINE_HEADERS, signal: AbortSignal.timeout(5_000) });
      engine = { ok: r.ok, latencyMs: Date.now() - t };
    } catch {
      engine = { ok: false };
    }
    res.json({
      api: { ok: true, uptimeSeconds: Math.round(process.uptime()) },
      database: { ok: !dbError, latencyMs: dbMs },
      engine,
    });
  })
);

router.get(
  '/analytics',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const since = new Date(Date.now() - 13 * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    const [users, videos, evaluations] = await Promise.all([
      db.from('user_account').select('status, role'),
      db.from('video').select('video_id, uploaded_at, content_category, sentiment'),
      db.from('evaluation').select('evaluation_id', { count: 'exact', head: true }),
    ]);
    for (const r of [users, videos, evaluations]) {
      if (r.error) throw new ApiError(500, `Failed to load analytics: ${r.error.message}`);
    }
    const tally = (rows, key) =>
      rows.reduce((acc, row) => ((acc[row[key] || 'unknown'] = (acc[row[key] || 'unknown'] || 0) + 1), acc), {});
    const perDay = [];
    for (let i = 0; i < 14; i += 1) {
      const day = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      perDay.push({
        day,
        uploads: videos.data.filter((v) => v.uploaded_at?.slice(0, 10) === day).length,
      });
    }
    res.json({
      users: { total: users.data.length, byStatus: tally(users.data, 'status') },
      videos: {
        total: videos.data.length,
        byCategory: tally(videos.data, 'content_category'),
        bySentiment: tally(videos.data, 'sentiment'),
        perDay,
      },
      evaluations: { total: evaluations.count ?? 0 },
    });
  })
);

export default router;
