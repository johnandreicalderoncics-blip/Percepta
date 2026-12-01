import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTrendPlatforms, trendStatus } from '../src/routes/trends.js';

const catalog = [
  { platform_id: 'tt-id', name: 'TikTok' },
  { platform_id: 'ig-id', name: 'Instagram Reels' },
  { platform_id: 'other-id', name: 'YouTube' },
];

test('formatTrendPlatforms groups the latest rows per platform and category', () => {
  const platforms = formatTrendPlatforms(
    catalog,
    [
      { platformId: 'tt-id', run: { run_id: 'run-tt', run_date: '2026-11-08' } },
      { platformId: 'ig-id', run: { run_id: 'run-ig', run_date: '2026-11-08' } },
    ],
    [
      {
        history_id: 'history-1',
        run_id: 'run-tt',
        rank: 1,
        value: '#food',
        count: 12,
        tgr: null,
        category: { name: 'hashtag' },
      },
      {
        history_id: 'history-2',
        run_id: 'run-ig',
        rank: 1,
        value: 'original sound',
        count: 8,
        tgr: 15,
        category: { name: 'audio' },
      },
      {
        history_id: 'ignored',
        run_id: 'run-tt',
        rank: null,
        value: 'not active',
        count: 3,
        tgr: 0,
        category: { name: 'keyword' },
      },
    ]
  );

  assert.deepEqual(platforms.map(({ name }) => name), ['Instagram Reels', 'TikTok']);
  const instagram = platforms.find(({ id }) => id === 'ig-id');
  const tiktok = platforms.find(({ id }) => id === 'tt-id');
  assert.equal(instagram.audio[0].status, 'Growing');
  assert.equal(instagram.audio[0].tgr, 15);
  assert.equal(tiktok.hashtag[0].status, 'New');
  assert.equal(tiktok.keyword.length, 0);
});

test('formatTrendPlatforms returns empty platform groups before first collection', () => {
  const platforms = formatTrendPlatforms(catalog, [], []);

  assert.equal(platforms.length, 2);
  assert.ok(platforms.every((platform) => platform.run === null));
  assert.ok(platforms.every((platform) => platform.audio.length === 0));
});

test('formatTrendPlatforms groups rows from the active_trend view', () => {
  const [platform] = formatTrendPlatforms(
    catalog,
    [{ platformId: 'tt-id', run: { run_id: 'run-tt', run_date: '2026-11-13' } }],
    [{
      history_id: 'refresh-row-1',
      run_id: 'run-tt',
      rank: 1,
      value: '#currentlypopular',
      count: 15,
      tgr: 12.5,
      category_name: 'hashtag',
    }]
  ).filter(({ id }) => id === 'tt-id');

  assert.equal(platform.hashtag[0].value, '#currentlypopular');
});

test('trendStatus names each trajectory', () => {
  assert.equal(trendStatus(null), 'New');
  assert.equal(trendStatus(undefined), 'New');
  assert.equal(trendStatus(12.5), 'Growing');
  assert.equal(trendStatus(0), 'Steady');
  assert.equal(trendStatus(-8.3), 'Declining');
});

test('formatTrendPlatforms labels steady and declining trends', () => {
  const row = (rank, tgr) => ({
    history_id: `history-${rank}`,
    run_id: 'run-tt',
    rank,
    value: `value-${rank}`,
    count: 10 - rank,
    tgr,
    category: { name: 'hashtag' },
  });

  const platforms = formatTrendPlatforms(
    catalog,
    [{ platformId: 'tt-id', run: { run_id: 'run-tt', run_date: '2026-11-08' } }],
    [row(1, null), row(2, 12.5), row(3, 0), row(4, -8.3)]
  );

  const tiktok = platforms.find(({ id }) => id === 'tt-id');
  assert.deepEqual(
    tiktok.hashtag.map(({ status }) => status),
    ['New', 'Growing', 'Steady', 'Declining']
  );
  assert.equal(tiktok.hashtag[3].tgr, -8.3);
});
