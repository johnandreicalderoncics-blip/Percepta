import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError, asyncHandler } from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();
const EMPTY_GROUPS = () => ({ audio: [], hashtag: [], keyword: [] });
const SUPPORTED_PLATFORMS = new Set(['tiktok', 'instagram reels']);

// Growth orders the ranked list; it does not gate entry. An item with a TGR of
// zero or below still met the occurrence threshold for today's sample.
export const trendStatus = (tgr) => {
  if (tgr === null || tgr === undefined) return 'New';
  if (tgr > 0) return 'Growing';
  if (tgr < 0) return 'Declining';
  return 'Steady';
};

export const formatTrendPlatforms = (catalog, snapshots, rows) => {
  const platformByRunId = new Map(
    snapshots
      .filter(({ run }) => run)
      .map(({ platformId, run }) => [run.run_id, platformId])
  );
  const platforms = catalog
    .filter((platform) => SUPPORTED_PLATFORMS.has(platform.name.toLowerCase()))
    .map((platform) => {
      const snapshot = snapshots.find(({ platformId }) => platformId === platform.platform_id);
      return {
        id: platform.platform_id,
        name: platform.name,
        run: snapshot?.run || null,
        ...EMPTY_GROUPS(),
      };
    });
  const platformById = new Map(platforms.map((platform) => [platform.id, platform]));

  for (const row of rows) {
    const platformId = platformByRunId.get(row.run_id);
    const platform = platformById.get(platformId);
    const category = (row.category?.name ?? row.category_name)?.toLowerCase();
    if (
      !platform ||
      row.rank === null ||
      row.rank === undefined ||
      !Object.hasOwn(platform, category)
    ) continue;
    platform[category].push({
      id: row.rank,
      historyId: row.history_id,
      value: row.value,
      count: row.count,
      tgr: row.tgr,
      status: trendStatus(row.tgr),
    });
  }

  for (const [name, id] of [
    ['TikTok', 'tiktok'],
    ['Instagram Reels', 'instagram_reels'],
  ]) {
    if (!platforms.some((platform) => platform.name.toLowerCase() === name.toLowerCase())) {
      platforms.push({ id, name, run: null, ...EMPTY_GROUPS() });
    }
  }
  return platforms.sort((left, right) => left.name.localeCompare(right.name));
};

router.get(
  '/',
  requireAuth,
  asyncHandler(async (_req, res) => {
    const db = getDb();
    const { data: catalog, error: catalogError } = await db
      .from('platform')
      .select('platform_id, name')
      .order('name', { ascending: true });
    if (catalogError) throw new ApiError(500, `Failed to load platforms: ${catalogError.message}`);

    const supported = catalog.filter((platform) =>
      SUPPORTED_PLATFORMS.has(platform.name.toLowerCase())
    );
    const snapshots = await Promise.all(supported.map(async (platform) => {
      const { data: runs, error: runError } = await db
        .from('collection_run')
        .select('run_id, run_date, sample_size')
        .eq('platform_id', platform.platform_id)
        .eq('status', 'successful')
        .order('run_date', { ascending: false })
        .order('run_id', { ascending: false })
        .limit(1);
      if (runError) {
        throw new ApiError(500, `Failed to load collection run: ${runError.message}`);
      }
      return { platformId: platform.platform_id, run: runs[0] || null };
    }));

    const runIds = snapshots.map(({ run }) => run?.run_id).filter(Boolean);
    let rows = [];
    if (runIds.length > 0) {
      const { data, error } = await db
        .from('active_trend')
        .select('history_id, run_id, value, count, tgr, rank, category_name')
        .in('run_id', runIds)
        .not('rank', 'is', null)
        .order('rank', { ascending: true });
      if (error) throw new ApiError(500, `Failed to load trend history: ${error.message}`);
      rows = data;
    }

    res.json({ platforms: formatTrendPlatforms(catalog, snapshots, rows) });
  })
);

export default router;
