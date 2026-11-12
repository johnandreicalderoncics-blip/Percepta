// REST client for the Percepta backend (see ../server). The browser never
// talks to Supabase directly: every read and write goes through the API,
// which authenticates the caller with an HTTP-only session cookie. No
// credentials, tokens, or secrets are handled in this file.
const BASE = import.meta.env.VITE_API_URL ?? '/api';

export class ApiError extends Error {
  constructor(message, { status = null, details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export const toFriendlyError = (err) => {
  if (err instanceof ApiError) return err.message;
  if (err?.message?.includes('Failed to fetch') || err?.message?.includes('NetworkError')) {
    return 'Could not reach the Percepta API. Make sure the backend is running (cd server && npm run dev).';
  }
  return err?.message || 'Unexpected error.';
};

const request = async (path, { method = 'GET', body } = {}) => {
  let response;
  try {
    response = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      ...(body !== undefined
        ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch {
    throw new ApiError(
      'Could not reach the Percepta API. Make sure the backend is running (cd server && npm run dev).'
    );
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error || `Request failed (${response.status}).`, {
      status: response.status,
      details: data.details ?? null,
    });
  }
  return data;
};

export const fetchPlatforms = async () => {
  const data = await request('/platforms');
  return data.platforms;
};

export const fetchMetadataCategories = async () => {
  const data = await request('/categories');
  return data.categories;
};

export const fetchLatestTrends = () => request('/trends');

export const fetchTrendRunStatus = async () => {
  const data = await fetchLatestTrends();
  const runs = data.platforms
    .map((platform) => platform.run)
    .filter(Boolean)
    .sort((left, right) => right.run_date.localeCompare(left.run_date));
  const counts = data.platforms.reduce(
    (total, platform) => ({
      audio: total.audio + platform.audio.length,
      hashtag: total.hashtag + platform.hashtag.length,
      keyword: total.keyword + platform.keyword.length,
    }),
    { audio: 0, hashtag: 0, keyword: 0 }
  );
  return {
    platforms: data.platforms,
    run: runs[0] || null,
    counts,
  };
};

export const fetchUserVideos = async () => {
  const data = await request('/videos');
  return data.videos;
};

export const fetchUserRecommendations = async () => {
  const data = await request('/recommendations');
  return data.recommendations;
};

export const fetchDashboardData = async () => {
  const data = await request('/dashboard');
  return { videos: data.videos, recommendations: data.recommendations };
};

export const saveVideo = async ({ filename, caption, hashtags, keywords, audioTitle }) => {
  const data = await request('/videos', {
    method: 'POST',
    body: { filename, caption, hashtags, keywords, audioTitle },
  });
  return data.video_id;
};

export const scoreVideo = async (videoId, platform) => {
  const data = await request(`/videos/${videoId}/fit-score`, {
    method: 'POST',
    body: { platform },
  });
  return data.score;
};

export const deleteVideo = async (videoId) => {
  await request(`/videos/${videoId}`, { method: 'DELETE' });
};

export const deleteUserVideos = async () => {
  const data = await request('/videos', { method: 'DELETE' });
  if (data.failed?.length > 0) {
    throw new ApiError(
      `Cleared ${data.deleted} video(s), but ${data.failed.length} could not be deleted: ${data.failed[0].error}`
    );
  }
  return data.deleted;
};
