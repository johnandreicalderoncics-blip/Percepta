import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreWithTrendEngine } from '../src/trendScorer.js';
import { ApiError } from '../src/http.js';

const config = {
  url: 'http://127.0.0.1:8000',
  apiKey: 's'.repeat(32),
};

const validScore = {
  platform: 'tiktok',
  video_id: 'video-1',
  matched_elements: 2,
  total_elements: 3,
  score: 66.667,
  category_scores: [],
};

test('scoreWithTrendEngine sends the server-only API key and returns a valid score', async () => {
  let request;
  const result = await scoreWithTrendEngine(
    { platform: 'tiktok', video_id: 'video-1' },
    {
      ...config,
      fetchImpl: async (url, options) => {
        request = { url, options };
        return Response.json(validScore);
      },
    }
  );

  assert.equal(request.url, 'http://127.0.0.1:8000/fit-score');
  assert.equal(request.options.headers['X-API-Key'], config.apiKey);
  assert.deepEqual(JSON.parse(request.options.body), {
    platform: 'tiktok',
    video_id: 'video-1',
  });
  assert.deepEqual(result, validScore);
});

test('scoreWithTrendEngine rejects missing configuration', async () => {
  await assert.rejects(
    scoreWithTrendEngine({}, { url: config.url, apiKey: null }),
    (error) => error instanceof ApiError && error.status === 503
  );
});

test('scoreWithTrendEngine reports scoring validation errors', async () => {
  await assert.rejects(
    scoreWithTrendEngine({}, {
      ...config,
      fetchImpl: async () => Response.json(
        { detail: 'At least three unique metadata elements are required' },
        { status: 422 }
      ),
    }),
    (error) =>
      error instanceof ApiError &&
      error.status === 422 &&
      error.message.includes('three unique metadata elements')
  );
});

test('scoreWithTrendEngine rejects malformed success responses', async () => {
  await assert.rejects(
    scoreWithTrendEngine({}, {
      ...config,
      fetchImpl: async () => Response.json({ score: 'high' }),
    }),
    (error) => error instanceof ApiError && error.status === 502
  );
});
