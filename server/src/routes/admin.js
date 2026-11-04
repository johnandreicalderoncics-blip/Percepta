import { Router } from 'express';
import { getDb } from '../db.js';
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

// Only these columns ever leave the server for admin listings.
const ADMIN_USER_COLUMNS = 'user_id, name, email, role, status, consent_at';

const requireUuidParam = (value, label) => {
  if (!isUuid(value)) throw new ApiError(400, `Invalid ${label} id.`);
  return value;
};

// GET /api/admin/users — full account list (safe fields only).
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

// POST /api/admin/users — create an account with a server-hashed password.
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

// PATCH /api/admin/users/:userId — update name, role, and/or status.
// Email and password are intentionally not editable here.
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

// DELETE /api/admin/users/:userId — removes the account. The user's auth
// tokens are removed first (FK); other referencing records (videos,
// evaluations) surface a 409 instead of cascading, since the schema may not
// define ON DELETE behavior and must not be altered.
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

// POST /api/admin/trends/refresh — trend collection is not implemented in
// this API yet; respond honestly instead of simulating a successful run.
router.post(
  '/trends/refresh',
  requireAuth,
  requireAdmin,
  asyncHandler(async (_req, _res, next) => {
    next(new ApiError(501, 'Trend collection is not implemented in the API yet. Collection runs are created by the data pipeline (Apify/Firecrawl).'));
  })
);

export default router;
