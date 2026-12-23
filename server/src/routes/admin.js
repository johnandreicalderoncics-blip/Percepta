import { Router } from 'express';
import { getDb } from '../db.js';
import { getConfig } from '../env.js';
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
const DEFAULT_ACTIVITY_LIMIT = 20;
const MAX_ACTIVITY_LIMIT = 50;
const OVERVIEW_RUN_LIMIT = 6;

const writeAuditLog = async (db, req, { action, targetType, targetId, metadata = {} }) => {
  const { error } = await db.from('admin_audit_log').insert({
    actor_user_id: req.user.user_id,
    action,
    target_type: targetType,
    target_id: targetId == null ? null : String(targetId),
    metadata,
  });
  if (error) {
    throw new ApiError(
      500,
      `The action completed, but its audit entry could not be saved: ${error.message}`
    );
  }
};

const requireUuidParam = (value, label) => {
  if (!isUuid(value)) throw new ApiError(400, `Invalid ${label} id.`);
  return value;
};

router.get(
  '/collection-runs',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const { data: runs, error: runsError } = await db
      .from('collection_run')
      .select('run_id, platform_id, run_date, status, sample_size')
      .order('run_date', { ascending: false })
      .order('run_id', { ascending: false })
      .limit(OVERVIEW_RUN_LIMIT);
    if (runsError) throw new ApiError(500, `Failed to load collection runs: ${runsError.message}`);

    if (!runs.length) {
      return res.json({ runs: [] });
    }

    const runIds = runs.map((run) => run.run_id);
    const platformIds = [...new Set(runs.map((run) => run.platform_id))];
    const [detailsResult, platformsResult] = await Promise.all([
      db
        .from('trend_engine_run_details')
        .select('run_id, run_status, started_at, completed_at')
        .in('run_id', runIds),
      db
        .from('platform')
        .select('platform_id, name')
        .in('platform_id', platformIds),
    ]);
    if (detailsResult.error) {
      throw new ApiError(500, `Failed to load collection run details: ${detailsResult.error.message}`);
    }
    if (platformsResult.error) {
      throw new ApiError(500, `Failed to load collection platforms: ${platformsResult.error.message}`);
    }

    const detailsByRun = new Map(detailsResult.data.map((detail) => [detail.run_id, detail]));
    const platformNames = new Map(
      platformsResult.data.map((platform) => [platform.platform_id, platform.name])
    );
    res.json({
      runs: runs.map((run) => ({
        ...run,
        platform_name: platformNames.get(run.platform_id) || 'Unknown platform',
        ...detailsByRun.get(run.run_id),
      })),
    });
  })
);

router.get(
  '/activity',
  requireAuth,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? DEFAULT_ACTIVITY_LIMIT);
    if (!Number.isInteger(page) || page < 1) {
      throw new ApiError(400, 'Activity page must be a positive integer.');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ACTIVITY_LIMIT) {
      throw new ApiError(400, `Activity limit must be between 1 and ${MAX_ACTIVITY_LIMIT}.`);
    }

    const { data, error } = await getDb()
      .from('admin_audit_log')
      .select('audit_id, actor_user_id, action, target_type, target_id, metadata, created_at')
      .order('created_at', { ascending: false })
      .order('audit_id', { ascending: false })
      .range((page - 1) * limit, page * limit);
    if (error) throw new ApiError(500, `Failed to load admin activity: ${error.message}`);

    const activities = data.slice(0, limit);
    const actorIds = [...new Set(activities.map((item) => item.actor_user_id).filter(Boolean))];
    let actorsById = new Map();
    if (actorIds.length) {
      const { data: actors, error: actorsError } = await getDb()
        .from('user_account')
        .select('user_id, name, email')
        .in('user_id', actorIds);
      if (actorsError) {
        throw new ApiError(500, `Failed to load admin activity actors: ${actorsError.message}`);
      }
      actorsById = new Map(actors.map((actor) => [actor.user_id, actor]));
    }

    res.json({
      activities: activities.map((item) => ({
        ...item,
        actor: actorsById.get(item.actor_user_id) || null,
      })),
      page,
      limit,
      hasMore: data.length > limit,
    });
  })
);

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
    await writeAuditLog(getDb(), req, {
      action: 'user.created',
      targetType: 'user',
      targetId: user.user_id,
      metadata: { role: user.role, status: user.status },
    });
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
    await writeAuditLog(getDb(), req, {
      action: 'user.updated',
      targetType: 'user',
      targetId: user.user_id,
      metadata: { fields: Object.keys(updates) },
    });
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
    await writeAuditLog(db, req, {
      action: 'user.deleted',
      targetType: 'user',
      targetId: user.user_id,
    });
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
        headers: { 'X-API-Key': trendScorerApiKey },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ApiError(503, 'The trend engine could not be reached.');
    }
    if (response.status === 409) throw new ApiError(409, 'A collection run is already in progress.');
    if (!response.ok) throw new ApiError(502, 'The trend engine refused the refresh request.');
    await writeAuditLog(getDb(), _req, {
      action: 'trend.refresh_started',
      targetType: 'trend_collection',
      targetId: null,
      metadata: { status: 'started' },
    });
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
      const r = await fetch(`${trendScorerUrl}/healthz`, { signal: AbortSignal.timeout(5_000) });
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
