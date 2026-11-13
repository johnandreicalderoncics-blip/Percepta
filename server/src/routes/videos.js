import { Router } from 'express';
import { getDb } from '../db.js';
import {
  ApiError,
  asyncHandler,
  isUuid,
  optionalText,
  validateFilename,
} from '../http.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { getConfig } from '../env.js';
import { scoreWithTrendEngine } from '../trendScorer.js';

const router = Router();
const SCORABLE_PLATFORMS = new Set(['tiktok', 'instagram_reels']);

// Splits "#a #b, c" style input into clean unique element values.
const splitTags = (raw) => {
  const seen = new Set();
  for (const part of String(raw ?? '').split(/[\s,]+/)) {
    const tag = part.replace(/^#+/, '').trim();
    if (tag) seen.add(tag);
  }
  return [...seen];
};

const splitKeywords = (raw) => {
  const seen = new Set();
  for (const part of String(raw ?? '').split(/,+/)) {
    const keyword = part.trim();
    if (keyword) seen.add(keyword);
  }
  return [...seen];
};

// Builds video_element rows for the creator-supplied metadata. Category ids
// come from the metadata_category table, never assumed.
const buildElementRows = async (db, videoId, { hashtags, keywords, audioTitle }) => {
  const { data: categories, error } = await db
    .from('metadata_category')
    .select('category_id, name');
  if (error) throw new ApiError(500, `Failed to load metadata categories: ${error.message}`);

  const categoryIdByName = Object.fromEntries(
    categories.map((category) => [category.name.toLowerCase(), category.category_id])
  );

  const rows = [];
  const addRows = (values, categoryName) => {
    const categoryId = categoryIdByName[categoryName];
    if (categoryId === undefined) {
      throw new ApiError(500, `metadata_category is missing the expected "${categoryName}" row.`);
    }
    for (const value of values) {
      rows.push({ video_id: videoId, category_id: categoryId, value, source: 'creator' });
    }
  };

  addRows(splitTags(hashtags), 'hashtag');
  addRows(splitKeywords(keywords), 'keyword');
  addRows(splitKeywords(audioTitle), 'audio');
  return rows;
};

// Deletes a video the user owns: elements first (FK-safety), then the video.
// Returns a PostgREST error instead of throwing, for batch reporting.
const deleteOwnedVideo = async (db, videoId, userId) => {
  const { error: elementError } = await db
    .from('video_element')
    .delete()
    .eq('video_id', videoId);
  if (elementError) return elementError;

  const { error: videoError } = await db
    .from('video')
    .delete()
    .eq('video_id', videoId)
    .eq('user_id', userId);
  return videoError ?? null;
};

// GET /api/videos — the signed-in user's videos with their elements.
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { data, error } = await getDb()
      .from('video')
      .select(
        'video_id, filename, thumbnail_path, caption, content_category, sentiment, status, uploaded_at, elements:video_element(element_id, value, source, category:metadata_category(category_id, name))'
      )
      .eq('user_id', req.user.user_id)
      .order('uploaded_at', { ascending: false });
    if (error) throw new ApiError(500, `Failed to load videos: ${error.message}`);
    res.json({ videos: data });
  })
);

// POST /api/videos — persist an upload's record plus creator metadata.
router.post(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const filename = validateFilename(req.body?.filename);
    const caption = optionalText(req.body?.caption, 1000, 'Caption');
    const hashtags = optionalText(req.body?.hashtags, 500, 'Hashtags');
    const keywords = optionalText(req.body?.keywords, 500, 'Keywords');
    const audioTitle = optionalText(req.body?.audioTitle, 300, 'Audio title');

    const db = getDb();
    const { data: video, error } = await db
      .from('video')
      .insert({ user_id: req.user.user_id, filename, caption, status: 'uploaded' })
      .select('video_id')
      .single();
    if (error) throw new ApiError(500, `Failed to save video: ${error.message}`);

    try {
      const elements = await buildElementRows(db, video.video_id, { hashtags, keywords, audioTitle });
      if (elements.length > 0) {
        const { error: elementError } = await db.from('video_element').insert(elements);
        if (elementError) throw elementError;
      }
    } catch (elementError) {
      // Don't leave an orphaned video row when its elements fail to save.
      await db.from('video').delete().eq('video_id', video.video_id);
      throw new ApiError(500, `Failed to save video elements: ${elementError.message}`);
    }

    res.status(201).json({ video_id: video.video_id });
  })
);

// POST /api/videos/:videoId/fit-score — score only a video owned by the
// authenticated user. The Python API key stays between backend services.
router.post(
  '/:videoId/fit-score',
  requireAuth,
  asyncHandler(async (req, res) => {
    const videoId = req.params.videoId;
    if (!isUuid(videoId)) throw new ApiError(400, 'Invalid video id.');

    const platform = String(req.body?.platform ?? '').trim().toLowerCase();
    if (!SCORABLE_PLATFORMS.has(platform)) {
      throw new ApiError(400, 'Choose TikTok or Instagram Reels for scoring.');
    }

    const db = getDb();
    const { data: video, error: videoError } = await db
      .from('video')
      .select('video_id, caption, content_category')
      .eq('video_id', videoId)
      .eq('user_id', req.user.user_id)
      .maybeSingle();
    if (videoError) throw new ApiError(500, `Failed to load video: ${videoError.message}`);
    if (!video) throw new ApiError(404, 'Video not found.');

    const { data: elements, error: elementsError } = await db
      .from('video_element')
      .select('value, category:metadata_category(name)')
      .eq('video_id', videoId);
    if (elementsError) {
      throw new ApiError(500, `Failed to load video metadata: ${elementsError.message}`);
    }

    const byCategory = { audio: [], hashtag: [], keyword: [] };
    for (const element of elements) {
      const category = element.category?.name?.toLowerCase();
      if (category in byCategory) byCategory[category].push(element.value);
    }
    if (
      byCategory.hashtag.slice(0, 5).some((value) => value.length > 200) ||
      byCategory.keyword.slice(0, 5).some((value) => value.length > 200)
    ) {
      throw new ApiError(400, 'Hashtags and keywords must be 200 characters or fewer.');
    }

    const config = getConfig();
    const result = await scoreWithTrendEngine(
      {
        platform,
        video_id: video.video_id,
        caption: video.caption || '',
        content_category: video.content_category || 'uncategorized',
        audio_title: byCategory.audio[0] || null,
        hashtags: byCategory.hashtag.slice(0, 5),
        keywords: byCategory.keyword.slice(0, 5),
      },
      {
        url: config.trendScorerUrl,
        apiKey: config.trendScorerApiKey,
      }
    );
    res.json({ score: result });
  })
);

// DELETE /api/videos/:videoId — delete one of the user's own videos.
router.delete(
  '/:videoId',
  requireAuth,
  asyncHandler(async (req, res) => {
    const videoId = req.params.videoId;
    if (!isUuid(videoId)) throw new ApiError(400, 'Invalid video id.');

    const db = getDb();
    const { data: owned, error: ownedError } = await db
      .from('video')
      .select('video_id')
      .eq('video_id', videoId)
      .eq('user_id', req.user.user_id)
      .limit(1);
    if (ownedError) throw new ApiError(500, `Failed to look up video: ${ownedError.message}`);
    if (!owned?.length) throw new ApiError(404, 'Video not found.');

    const deleteError = await deleteOwnedVideo(db, videoId, req.user.user_id);
    if (deleteError) {
      const status = deleteError.code === '23503' ? 409 : 500;
      throw new ApiError(status, `Cannot delete this video: ${deleteError.message}`);
    }
    res.json({ deleted: true });
  })
);

// DELETE /api/videos — "Clear All": deletes every video the user owns.
// Partial failures are reported honestly instead of pretending success.
router.delete(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const db = getDb();
    const { data: videos, error } = await db
      .from('video')
      .select('video_id')
      .eq('user_id', req.user.user_id);
    if (error) throw new ApiError(500, `Failed to list videos: ${error.message}`);

    let deleted = 0;
    const failed = [];
    for (const video of videos) {
      const deleteError = await deleteOwnedVideo(db, video.video_id, req.user.user_id);
      if (deleteError) {
        failed.push({ video_id: video.video_id, error: deleteError.message });
      } else {
        deleted += 1;
      }
    }
    res.json({ deleted, failed });
  })
);

export default router;
