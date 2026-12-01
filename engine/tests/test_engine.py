from datetime import UTC, date, datetime

import pytest

from percepta.engine import (
    ActiveTrend,
    compute_daily_frequencies,
    rank_active_trends,
    score_platform_fit,
    trend_status,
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
    audio_title: str | None = "Pasilyo",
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
    assert by_key[(ElementCategory.AUDIO, "pasilyo")] == 6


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


def test_non_growing_existing_trends_are_not_ranked_when_excluded():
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
        trend(ElementCategory.AUDIO, "PASILYO"),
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


def _key(value):
    return (Platform.TIKTOK, ElementCategory.AUDIO, normalize_value(value, ElementCategory.AUDIO))


def _rank_with_history(today, history, *, include_non_growing=False):
    return rank_active_trends(
        [frequency(ElementCategory.AUDIO, value, count) for value, count in today],
        previous_frequencies=history[0],
        minimum_occurrences=5,
        history=history,
        daily_minimum=2,
        stability_min_days=2,
        include_non_growing=include_non_growing,
    )


def test_stability_rule_requires_repeat_days_and_five_total():
    ranked = _rank_with_history(
        [("Sound A", 2), ("Sound B", 3), ("Sound C", 5), ("Sound D", 1), ("Sound G", 2)],
        [{_key("Sound B"): 2.0, _key("Sound G"): 3.0}, {}],
    )
    values = {t.value for t in ranked}
    assert "Sound A" not in values
    assert "Sound B" in values
    assert "Sound C" in values
    assert "Sound D" not in values
    # Sound G passes the stability rule (2 today, 3.0 yesterday, 5 across the
    # window) and is excluded only because its TGR is negative.
    assert "Sound G" not in values


def test_stability_eligible_but_declining_item_ranks_when_non_growing_included():
    ranked = _rank_with_history(
        [("Sound A", 2), ("Sound B", 3), ("Sound C", 5), ("Sound D", 1), ("Sound G", 2)],
        [{_key("Sound B"): 2.0, _key("Sound G"): 3.0}, {}],
        include_non_growing=True,
    )
    by_value = {t.value: t for t in ranked}
    assert "Sound G" in by_value
    assert by_value["Sound G"].growth_rate_percent == pytest.approx(-25.0)
    assert by_value["Sound G"].is_new is False
    # Still excluded: Sound A and Sound D never met the eligibility rule.
    assert "Sound A" not in by_value
    assert "Sound D" not in by_value


def test_stability_rule_counts_two_days_back():
    ranked = _rank_with_history(
        [("Sound E", 2)],
        [{}, {_key("Sound E"): 3.0}],
    )
    assert [t.value for t in ranked] == ["Sound E"]


def test_two_today_and_two_yesterday_is_not_enough():
    ranked = _rank_with_history(
        [("Sound F", 2)],
        [{_key("Sound F"): 2.0}, {}],
    )
    assert ranked == ()


def test_audio_matches_on_title_without_artist():
    from percepta.models import audio_matches

    assert audio_matches("Guzarish", "guzarish — satinder sartaaj")
    assert audio_matches("guzarish — satinder sartaaj", "Guzarish — Satinder Sartaaj")
    assert not audio_matches("Ambiance", "guzarish — satinder sartaaj")


@pytest.mark.asyncio
async def test_score_records_which_trend_each_element_matched():
    trends = [
        ActiveTrend(Platform.TIKTOK, ElementCategory.AUDIO, "Guzarish — Satinder Sartaaj", 5, 5.0, None, True, COLLECTED_ON),
        ActiveTrend(Platform.TIKTOK, ElementCategory.HASHTAG, "food", 5, 5.0, None, True, COLLECTED_ON),
    ]
    score = await score_platform_fit(
        post("p", hashtags=("#food", "#other"), keywords=("meal prep",), audio_title="guzarish"),
        trends,
        keyword_matcher=NeverMatch(),
    )
    matched = {(r.category, r.matched_trend) for r in score.element_results if r.matched}
    assert (ElementCategory.AUDIO, "Guzarish — Satinder Sartaaj") in matched
    assert (ElementCategory.HASHTAG, "food") in matched
    assert score.matched_elements == 2


def test_complete_keywords_fills_from_caption_then_transcript_then_ocr():
    from percepta.models import complete_keywords

    result = complete_keywords(
        ["bazaar"],
        ["", "Hi guys, handmade charms sa bazaar namin", "SALE keychain"],
    )
    assert result == ("bazaar", "handmade", "charms", "sale", "keychain")


def test_original_audio_with_artist_can_rank_and_matches_only_that_artist():
    from percepta.models import audio_matches

    ranked = rank_active_trends(
        [frequency(ElementCategory.AUDIO, "original audio", 10),
         frequency(ElementCategory.AUDIO, "original audio — androosgameplay", 9),
         frequency(ElementCategory.AUDIO, "Guzarish — Satinder", 6)],
        previous_frequencies=None,
        minimum_occurrences=5,
    )
    assert [t.value for t in ranked] == [
        "original audio — androosgameplay",
        "Guzarish — Satinder",
    ]
    assert not audio_matches("pasilyo", "original sound — someone")
    assert audio_matches("original sound — someone", "original sound — someone")
    assert not audio_matches("original sound — someone", "original sound — someone else")


def _hashtags(today, previous, *, include_non_growing):
    return rank_active_trends(
        [frequency(ElementCategory.HASHTAG, value, count) for value, count in today],
        previous_frequencies={
            (Platform.TIKTOK, ElementCategory.HASHTAG, value): rate
            for value, rate in previous.items()
        },
        minimum_occurrences=5,
        history=[
            {
                (Platform.TIKTOK, ElementCategory.HASHTAG, value): rate
                for value, rate in previous.items()
            },
            {},
        ],
        daily_minimum=2,
        stability_min_days=2,
        include_non_growing=include_non_growing,
    )


def test_non_growing_trends_rank_below_growing_when_included():
    ranked = _hashtags(
        [("grow", 12), ("flat", 9), ("fall", 20)],
        {"grow": 10.0, "flat": 9.0, "fall": 40.0},
        include_non_growing=True,
    )

    assert [t.value for t in ranked] == ["grow", "flat", "fall"]
    assert ranked[0].growth_rate_percent > 0
    assert ranked[1].growth_rate_percent == pytest.approx(0.0)
    assert ranked[2].growth_rate_percent < 0


def test_including_non_growing_trends_does_not_move_existing_ranks():
    today = [("grow", 12), ("flat", 9), ("fall", 20), ("surge", 30)]
    previous = {"grow": 10.0, "flat": 9.0, "fall": 40.0, "surge": 5.0}

    excluded = [t.value for t in _hashtags(today, previous, include_non_growing=False)]
    included = [t.value for t in _hashtags(today, previous, include_non_growing=True)]

    assert excluded == ["surge", "grow"]
    assert included[: len(excluded)] == excluded


def test_new_trends_still_outrank_non_growing_trends():
    ranked = _hashtags(
        [("fresh", 5), ("fall", 40)],
        {"fall": 90.0},
        include_non_growing=True,
    )

    assert [t.value for t in ranked] == ["fresh", "fall"]
    assert ranked[0].is_new is True


def test_full_category_is_unchanged_when_non_growing_trends_are_included():
    today = [(f"grow{index}", 20 + index) for index in range(10)] + [("fall", 30)]
    previous = {f"grow{index}": 5.0 for index in range(10)} | {"fall": 60.0}

    excluded = _hashtags(today, previous, include_non_growing=False)
    included = _hashtags(today, previous, include_non_growing=True)

    assert len(excluded) == 10
    assert [t.value for t in included] == [t.value for t in excluded]
    assert "fall" not in {t.value for t in included}


def test_trend_status_names_each_trajectory():
    def trend(growth, *, is_new=False):
        return ActiveTrend(
            platform=Platform.TIKTOK,
            category=ElementCategory.HASHTAG,
            value="x",
            frequency=5,
            relative_frequency=5.0,
            growth_rate_percent=growth,
            is_new=is_new,
            collected_on=COLLECTED_ON,
        )

    assert trend_status(trend(None, is_new=True)) == "New"
    assert trend_status(trend(12.0)) == "Growing"
    assert trend_status(trend(0.0)) == "Steady"
    assert trend_status(trend(-12.0)) == "Declining"
