import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError, asyncHandler } from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

export const toPlatformId = (name) => {
  const key = String(name || '').toLowerCase();
  if (key.includes('tiktok')) return 'tiktok';
  if (key.includes('instagram')) return 'instagram_reels';
  return null;
};

export const asList = (value) => (Array.isArray(value) ? value : value ? [value] : []);

const fetchUserRecommendations = async (userId) => {
  const db = getDb();
  const { data: videos, error: videosError } = await db
    .from('video')
    .select('video_id')
    .eq('user_id', userId);
  if (videosError) throw new ApiError(500, `Failed to list videos: ${videosError.message}`);
  const videoIds = videos.map((video) => video.video_id);
  if (videoIds.length === 0) return [];

  const { data, error } = await db
    .from('evaluation')
    .select(
      'evaluation_id, trend_run_id, computed_at, llm_model, llm_temperature, prompt_version, video:video(video_id, filename, uploaded_at), recommendation:recommendation(recommendation_id, suggested_title, suggested_caption, feedback_text, items:recommendation_item(item_id, history_id, replaces_element_id, trend:trend_history(value, tgr, rank, category:metadata_category(name))))'
    )
    .in('video_id', videoIds)
    .order('computed_at', { ascending: false });
  if (error) throw new ApiError(500, `Failed to load recommendations: ${error.message}`);

  const runIds = [...new Set(data.map((e) => e.trend_run_id).filter(Boolean))];
  const platformByRun = new Map();
  if (runIds.length > 0) {
    const [{ data: runs, error: runError }, { data: platforms, error: platformError }] = await Promise.all([
      db.from('collection_run').select('run_id, platform_id').in('run_id', runIds),
      db.from('platform').select('platform_id, name'),
    ]);
    if (runError || platformError) {
      throw new ApiError(500, `Failed to load platforms: ${(runError || platformError).message}`);
    }
    const nameById = new Map(platforms.map((p) => [p.platform_id, p.name]));
    for (const run of runs) platformByRun.set(run.run_id, toPlatformId(nameById.get(run.platform_id)));
  }

  return data.map((evaluation) => ({
    ...evaluation,
    platform: platformByRun.get(evaluation.trend_run_id) || null,
    recommendation: asList(evaluation.recommendation),
  }));
};

router.get(
  '/recommendations',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ recommendations: await fetchUserRecommendations(req.user.user_id) });
  })
);

router.get(
  '/dashboard',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const { data: videos, error } = await db
      .from('video')
      .select(
        'video_id, filename, thumbnail_path, caption, content_category, sentiment, status, uploaded_at, elements:video_element(element_id, value, source, category:metadata_category(category_id, name))'
      )
      .eq('user_id', req.user.user_id)
      .order('uploaded_at', { ascending: false });
    if (error) throw new ApiError(500, `Failed to load videos: ${error.message}`);

    res.json({ videos, recommendations: await fetchUserRecommendations(req.user.user_id) });
  })
);

export default router;
