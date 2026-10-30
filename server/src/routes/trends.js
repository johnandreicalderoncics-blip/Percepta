import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError, asyncHandler } from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// GET /api/trends — ranked trend_history rows from the most recent
// collection_run, grouped by metadata_category name for the Trend Monitor UI.
router.get(
  '/',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getDb();

    const { data: runs, error: runError } = await db
      .from('collection_run')
      .select('run_id, run_date')
      .order('run_date', { ascending: false })
      .order('run_id', { ascending: false })
      .limit(1);
    if (runError) throw new ApiError(500, `Failed to load collection runs: ${runError.message}`);

    const run = runs?.[0];
    if (!run) {
      return res.json({ run: null, audio: [], hashtag: [], keyword: [] });
    }

    const { data: rows, error } = await db
      .from('trend_history')
      .select('history_id, value, count, tgr, rank, category:metadata_category(category_id, name)')
      .eq('run_id', run.run_id)
      .order('rank', { ascending: true });
    if (error) throw new ApiError(500, `Failed to load trend history: ${error.message}`);

    const groups = { audio: [], hashtag: [], keyword: [] };
    for (const row of rows) {
      const categoryName = row.category?.name?.toLowerCase();
      if (categoryName in groups) {
        groups[categoryName].push({ id: row.rank, value: row.value, tgr: row.tgr, count: row.count });
      }
    }

    res.json({ run: { run_id: run.run_id, run_date: run.run_date }, ...groups });
  })
);

export default router;
