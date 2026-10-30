import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError, asyncHandler } from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// GET /api/platforms — reference data for the two supported platforms.
router.get(
  '/platforms',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const { data, error } = await getDb()
      .from('platform')
      .select('platform_id, name')
      .order('platform_id', { ascending: true });
    if (error) throw new ApiError(500, `Failed to load platforms: ${error.message}`);
    res.json({ platforms: data });
  })
);

// GET /api/categories — audio / hashtag / keyword metadata categories.
router.get(
  '/categories',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const { data, error } = await getDb()
      .from('metadata_category')
      .select('category_id, name')
      .order('category_id', { ascending: true });
    if (error) throw new ApiError(500, `Failed to load categories: ${error.message}`);
    res.json({ categories: data });
  })
);

export default router;
