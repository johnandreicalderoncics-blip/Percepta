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
        platform_id: 'tt-id',
        rank: 1,
        value: '#food',
        count: 12,
        tgr: null,
        category: { name: 'hashtag' },
      },
      {
        history_id: 'history-2',
        platform_id: 'ig-id',
        rank: 1,
        value: 'original sound',
        count: 8,
        tgr: 15,
        category: { name: 'audio' },
      },
      {
        history_id: 'ignored',
        platform_id: 'tt-id',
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

test('formatTrendPlatforms groups rows from the active trend pool', () => {
  const [platform] = formatTrendPlatforms(
    catalog,
    [{ platformId: 'tt-id', run: { run_id: 'run-tt', run_date: '2026-11-13' } }],
    [{
      history_id: 'refresh-row-1',
      platform_id: 'tt-id',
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
    platform_id: 'tt-id',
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

test('formatTrendPlatforms keeps the current run ahead of carried-over rows', () => {
  // The pool view ranks the latest run's rows first and fills the remaining
  // slots with recent ones, each carrying the sample size it was counted in.
  const platforms = formatTrendPlatforms(
    catalog,
    [{ platformId: 'tt-id', run: { run_id: 'run-tt', run_date: '2026-12-11', sample_size: 100 } }],
    [
      {
        history_id: 'today-1',
        platform_id: 'tt-id',
        rank: 1,
        run_rank: 1,
        value: '#a',
        count: 18,
        tgr: null,
        sample_size: 100,
        last_seen_on: '2026-12-11',
        is_carried_over: false,
        category_name: 'hashtag',
      },
      {
        history_id: 'carried-1',
        platform_id: 'tt-id',
        rank: 2,
        run_rank: 4,
        value: '#b',
        count: 9,
        tgr: 6.5,
        sample_size: 50,
        last_seen_on: '2026-12-09',
        is_carried_over: true,
        category_name: 'hashtag',
      },
    ]
  );

  const tiktok = platforms.find(({ id }) => id === 'tt-id');
  assert.deepEqual(tiktok.hashtag.map(({ value }) => value), ['#a', '#b']);
  assert.equal(tiktok.hashtag[0].isCarriedOver, false);
  assert.equal(tiktok.hashtag[1].isCarriedOver, true);
  assert.equal(tiktok.hashtag[1].lastSeenOn, '2026-12-09');
  // The carried-over row keeps its own denominator, not the latest run's 100.
  assert.equal(tiktok.hashtag[1].sampleSize, 50);
});
