import { Router } from 'express';
import { getDb } from '../db.js';
import { ApiError, asyncHandler } from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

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
      'evaluation_id, computed_at, llm_model, llm_temperature, prompt_version, video:video(video_id, filename, uploaded_at), recommendation:recommendation(recommendation_id, suggested_title, suggested_caption, feedback_text, items:recommendation_item(item_id, history_id, replaces_element_id, trend:trend_history(value, tgr, rank, category:metadata_category(name))))'
    )
    .in('video_id', videoIds)
    .order('computed_at', { ascending: false });
  if (error) throw new ApiError(500, `Failed to load recommendations: ${error.message}`);
  return data.map((evaluation) => ({
    ...evaluation,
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
