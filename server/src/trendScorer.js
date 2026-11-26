import { ApiError } from './http.js';

export const ENGINE_HEADERS = { 'ngrok-skip-browser-warning': 'true' };

const isValidScore = (result, payload) =>
  result &&
  result.platform === payload.platform &&
  result.video_id === payload.video_id &&
  Number.isFinite(result.score) &&
  result.score >= 0 &&
  result.score <= 100 &&
  Number.isInteger(result.matched_elements) &&
  result.matched_elements >= 0 &&
  Number.isInteger(result.total_elements) &&
  result.total_elements >= 3 &&
  result.matched_elements <= result.total_elements &&
  Array.isArray(result.category_scores) &&
  result.category_scores.every((item) =>
    item &&
    typeof item.category === 'string' &&
    Number.isInteger(item.matched_elements) &&
    Number.isInteger(item.total_elements) &&
    item.total_elements > 0 &&
    item.matched_elements >= 0 &&
    item.matched_elements <= item.total_elements &&
    Number.isFinite(item.score) &&
    item.score >= 0 &&
    item.score <= 100
  );

export const scoreWithTrendEngine = async (
  payload,
  {
    url,
    apiKey,
    fetchImpl = fetch,
    timeoutMs = 240_000,
  }
) => {
  if (!url || !apiKey) {
    throw new ApiError(
      503,
      'Video scoring is not configured. Set TREND_SCORER_URL and TREND_SCORER_API_KEY on the Percepta server.'
    );
  }

  let response;
  try {
    response = await fetchImpl(`${url}/fit-score`, {
      method: 'POST',
      headers: {
        ...ENGINE_HEADERS,
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new ApiError(504, 'Video scoring timed out. Please try again.');
    }
    throw new ApiError(503, 'The video-scoring service could not be reached.');
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new ApiError(502, 'The video-scoring service returned an invalid response.');
  }

  if (!response.ok) {
    const message = typeof result?.detail === 'string'
      ? result.detail
      : 'The video-scoring service could not score this video.';
    const status = response.status === 422 ? 422 : response.status === 401 ? 503 : 502;
    throw new ApiError(status, message);
  }
  if (!isValidScore(result, payload)) {
    throw new ApiError(502, 'The video-scoring service returned an invalid score.');
  }
  return result;
};

export const analyzeWithTrendEngine = async (
  { buffer, filename, caption },
  { url, apiKey, fetchImpl = fetch, timeoutMs = 600_000 }
) => {
  if (!url || !apiKey) {
    throw new ApiError(
      503,
      'Video analysis is not configured. Set TREND_SCORER_URL and TREND_SCORER_API_KEY on the Percepta server.'
    );
  }
  const form = new FormData();
  form.append('file', new Blob([buffer]), filename);
  form.append('caption', caption || '');
  let response;
  try {
    response = await fetchImpl(`${url}/analyze`, {
      method: 'POST',
      headers: { ...ENGINE_HEADERS, 'X-API-Key': apiKey },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new ApiError(504, 'Video analysis timed out. Try a shorter clip.');
    }
    throw new ApiError(503, 'The video-analysis service could not be reached.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const status = response.status === 413 || response.status === 422 ? response.status : 502;
    throw new ApiError(status, body?.detail || 'Video analysis failed.');
  }
  if (!body || typeof body.transcript !== 'string' || typeof body.onscreen_text !== 'string') {
    throw new ApiError(502, 'Video analysis returned an invalid result.');
  }
  return body;
};
