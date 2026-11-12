from datetime import UTC, date, datetime

import pytest

from percepta.engine import (
    ActiveTrend,
    compute_daily_frequencies,
    rank_active_trends,
    score_platform_fit,
)
from percepta.models import ElementCategory, Platform, VideoPost, normalize_value


COLLECTED_ON = date(2026, 10, 19)
NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


class AlwaysMatch:
    async def matches_any(self, keyword: str, active_trends: tuple[str, ...]) -> bool:
        return keyword == "meal prep" and "meal planning" in active_trends


class NeverMatch:
    async def matches_any(self, keyword: str, active_trends: tuple[str, ...]) -> bool:
        return False


def post(
    post_id: str,
    *,
    platform: Platform = Platform.TIKTOK,
    hashtags: tuple[str, ...] = ("#food",),
    keywords: tuple[str, ...] = ("meal prep",),
    audio_title: str | None = "Original sound",
) -> VideoPost:
    return VideoPost(
        platform=platform,
        post_id=post_id,
        published_at=NOW,
        caption="",
        content_category="food",
        audio_title=audio_title,
        hashtags=hashtags,
        keywords=keywords,
    )


def frequency(
    category: ElementCategory, value: str, count: int, *, platform=Platform.TIKTOK
):
    from percepta.models import TrendFrequency

    return TrendFrequency(
        platform=platform,
        category=category,
        value=value,
        frequency=count,
        sample_size=100,
        collected_on=COLLECTED_ON,
    )


def trend(
    category: ElementCategory,
    value: str,
    *,
    platform=Platform.TIKTOK,
) -> ActiveTrend:
    return ActiveTrend(
        platform=platform,
        category=category,
        value=value,
        frequency=10,
        relative_frequency=10.0,
        growth_rate_percent=10.0,
        is_new=False,
        collected_on=COLLECTED_ON,
    )


def test_compute_daily_frequencies_counts_each_post_once_per_element():
    posts = [post(f"p{i}") for i in range(5)] + [
        post("p5", hashtags=("#FOOD",), keywords=())
    ] + [post(f"p{i}", hashtags=(), keywords=(), audio_title=None) for i in range(94)]

    frequencies = compute_daily_frequencies(
        posts, collected_on=COLLECTED_ON, sample_size=100
    )
    by_key = {(item.category, item.value): item.frequency for item in frequencies}

    assert by_key[(ElementCategory.HASHTAG, "food")] == 6
    assert by_key[(ElementCategory.KEYWORD, "meal prep")] == 5
    assert by_key[(ElementCategory.AUDIO, "original sound")] == 6


def test_frequency_engine_rejects_incomplete_samples():
    with pytest.raises(ValueError, match="Expected exactly 100 posts"):
        compute_daily_frequencies(
            [post("one")], collected_on=COLLECTED_ON, sample_size=100
        )


def test_frequency_engine_rejects_mixed_platform_samples():
    with pytest.raises(ValueError, match="cannot mix platforms"):
        compute_daily_frequencies(
            [
                post("tiktok"),
                post("instagram", platform=Platform.INSTAGRAM_REELS),
            ],
            collected_on=COLLECTED_ON,
            sample_size=2,
        )


def test_first_day_items_are_new_and_threshold_is_applied():
    ranked = rank_active_trends(
        [
            frequency(ElementCategory.HASHTAG, "#alpha", 8),
            frequency(ElementCategory.HASHTAG, "#beta", 4),
        ],
        previous_frequencies=None,
        minimum_occurrences=5,
    )

    assert len(ranked) == 1
    assert ranked[0].value == "#alpha"
    assert ranked[0].is_new is True
    assert ranked[0].growth_rate_percent is None
    assert ranked[0].relative_frequency == 8


def test_tgr_calculation_and_zero_previous_frequency_are_handled():
    ranked = rank_active_trends(
        [
            frequency(ElementCategory.KEYWORD, "rising", 15),
            frequency(ElementCategory.KEYWORD, "new", 7),
        ],
        previous_frequencies={
            (Platform.TIKTOK, ElementCategory.KEYWORD, "rising"): 10,
            (Platform.TIKTOK, ElementCategory.KEYWORD, "new"): 0,
        },
    )
    by_value = {item.value: item for item in ranked}

    assert by_value["rising"].growth_rate_percent == pytest.approx(45.454545)
    assert by_value["rising"].is_new is False
    assert by_value["new"].growth_rate_percent is None
    assert by_value["new"].is_new is True


def test_non_growing_existing_trends_are_not_ranked_as_active():
    ranked = rank_active_trends(
        [
            frequency(ElementCategory.HASHTAG, "declining", 9),
            frequency(ElementCategory.HASHTAG, "growing", 11),
        ],
        previous_frequencies={
            (Platform.TIKTOK, ElementCategory.HASHTAG, "declining"): 10,
            (Platform.TIKTOK, ElementCategory.HASHTAG, "growing"): 10,
        },
        minimum_occurrences=5,
    )

    assert [item.value for item in ranked] == ["growing"]
    assert ranked[0].growth_rate_percent == pytest.approx(9.090909)


def test_new_items_rank_first_and_categories_platforms_are_isolated():
    frequencies = [
        frequency(ElementCategory.HASHTAG, "growing", 40),
        frequency(ElementCategory.HASHTAG, "new-small", 5),
        frequency(ElementCategory.AUDIO, "audio", 6),
        frequency(
            ElementCategory.HASHTAG,
            "other-platform",
            30,
            platform=Platform.INSTAGRAM_REELS,
        ),
    ]
    ranked = rank_active_trends(
        frequencies,
        previous_frequencies={
            (Platform.TIKTOK, ElementCategory.HASHTAG, "growing"): 10,
            (Platform.INSTAGRAM_REELS, ElementCategory.HASHTAG, "other-platform"): 15,
        },
        minimum_occurrences=5,
    )

    assert [(item.platform, item.category) for item in ranked] == [
        (Platform.INSTAGRAM_REELS, ElementCategory.HASHTAG),
        (Platform.TIKTOK, ElementCategory.AUDIO),
        (Platform.TIKTOK, ElementCategory.HASHTAG),
        (Platform.TIKTOK, ElementCategory.HASHTAG),
    ]
    assert [item.value for item in ranked if item.category == ElementCategory.HASHTAG and item.platform == Platform.TIKTOK] == [
        "new-small",
        "growing",
    ]


def test_active_trend_limit_is_enforced_per_platform_and_category():
    ranked = rank_active_trends(
        [
            frequency(ElementCategory.KEYWORD, f"topic-{index:02}", 5)
            for index in range(12)
        ],
        previous_frequencies=None,
        limit_per_category=10,
    )

    assert len(ranked) == 10
    assert all(item.category == ElementCategory.KEYWORD for item in ranked)


def test_ranker_rejects_invalid_frequency_sample_values():
    with pytest.raises(ValueError, match="between zero and sample size"):
        rank_active_trends(
            [frequency(ElementCategory.AUDIO, "invalid", 101)],
            previous_frequencies=None,
        )



@pytest.mark.asyncio
async def test_fit_score_matches_exact_elements_and_judges_keywords():
    post_to_score = post("score", hashtags=("#Food", "offtrend"))
    active = [
        trend(ElementCategory.HASHTAG, "food"),
        trend(ElementCategory.AUDIO, "original SOUND"),
        trend(ElementCategory.KEYWORD, "meal planning"),
        trend(
            ElementCategory.HASHTAG,
            "food",
            platform=Platform.INSTAGRAM_REELS,
        ),
    ]

    result = await score_platform_fit(
        post_to_score, active, keyword_matcher=AlwaysMatch()
    )

    assert result is not None
    assert result.matched_elements == 3
    assert result.total_elements == 4
    assert result.score == pytest.approx(75)
    categories = {score.category: score for score in result.category_scores}
    assert categories[ElementCategory.HASHTAG].score == pytest.approx(50)
    assert categories[ElementCategory.AUDIO].score == 100
    assert categories[ElementCategory.KEYWORD].score == 100


@pytest.mark.asyncio
async def test_fit_score_is_not_produced_below_three_elements():
    result = await score_platform_fit(
        post("too-small", hashtags=("#food",), keywords=(), audio_title=None),
        [trend(ElementCategory.HASHTAG, "food")],
        keyword_matcher=NeverMatch(),
    )
    assert result is None


def test_normalization_used_for_history_keys_matches_collected_values():
    assert normalize_value("#Food", ElementCategory.HASHTAG) == "food"
