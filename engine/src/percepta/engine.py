from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Mapping, Protocol, Sequence

from percepta.models import (
    audio_matches,
    is_generic_audio,
    ElementCategory,
    Platform,
    TrendFrequency,
    VideoPost,
    normalize_value,
)


TrendKey = tuple[Platform, ElementCategory, str]


@dataclass(frozen=True)
class ActiveTrend:
    platform: Platform
    category: ElementCategory
    value: str
    frequency: int
    relative_frequency: float
    growth_rate_percent: float | None
    is_new: bool
    collected_on: date
    # Set when the trend comes from the active trend pool rather than from a
    # freshly ranked sample: `last_seen_on` is the run date the metrics above
    # were measured on, which for a carried-over trend is an earlier run.
    last_seen_on: date | None = None
    is_carried_over: bool = False


@dataclass(frozen=True)
class CategoryFitScore:
    category: ElementCategory
    matched_elements: int
    total_elements: int
    score: float


@dataclass(frozen=True)
class PlatformFitScore:
    platform: Platform
    matched_elements: int
    total_elements: int
    score: float
    category_scores: tuple[CategoryFitScore, ...]
    element_results: tuple["ElementResult", ...] = ()


@dataclass(frozen=True)
class ElementResult:
    category: ElementCategory
    value: str
    matched: bool
    matched_trend: str | None
    matched_status: str | None = None
    matched_tgr: float | None = None


class KeywordMatcher(Protocol):
    async def matches_any(
        self, keyword: str, active_trends: Sequence[str]
    ) -> bool: ...


def compute_daily_frequencies(
    posts: Sequence[VideoPost], *, collected_on: date, sample_size: int
) -> tuple[TrendFrequency, ...]:
    if sample_size <= 0:
        raise ValueError("sample_size must be greater than zero")
    if len(posts) != sample_size:
        raise ValueError(
            f"Expected exactly {sample_size} posts; received {len(posts)}"
        )
    if len({post.platform for post in posts}) > 1:
        raise ValueError("A daily sample cannot mix platforms")

    counters: Counter[TrendKey] = Counter()
    for post in posts:
        seen: set[TrendKey] = set()
        for element in post.elements():
            value = element.normalized_value
            if not value:
                continue
            key = (post.platform, element.category, value)
            if key not in seen:
                seen.add(key)
                counters[key] += 1

    return tuple(
        TrendFrequency(
            platform=platform,
            category=category,
            value=value,
            frequency=count,
            sample_size=sample_size,
            collected_on=collected_on,
        )
        for (platform, category, value), count in sorted(
            counters.items(), key=lambda item: tuple(str(part) for part in item[0])
        )
    )


def is_eligible(
    count: int,
    per_hundred: float,
    key: TrendKey,
    *,
    minimum_occurrences: int,
    history: Sequence[Mapping[TrendKey, float] | None] | None,
    daily_minimum: int | None,
    stability_min_days: int,
) -> bool:
    if history is None or daily_minimum is None:
        return count >= minimum_occurrences
    if count < daily_minimum:
        return False
    if count >= minimum_occurrences:
        return True
    prior = [day.get(key, 0.0) for day in history if day]
    days_present = 1 + sum(1 for value in prior if value > 0)
    window_total = per_hundred + sum(prior)
    return days_present >= stability_min_days and window_total >= minimum_occurrences


def rank_active_trends(
    frequencies: Sequence[TrendFrequency],
    *,
    previous_frequencies: Mapping[TrendKey, float] | None,
    minimum_occurrences: int = 5,
    limit_per_category: int = 10,
    history: Sequence[Mapping[TrendKey, float] | None] | None = None,
    daily_minimum: int | None = None,
    stability_min_days: int = 2,
    include_non_growing: bool = False,
) -> tuple[ActiveTrend, ...]:
    if minimum_occurrences <= 0 or limit_per_category <= 0:
        raise ValueError("minimum_occurrences and limit_per_category must be positive")

    groups: dict[tuple[Platform, ElementCategory], list[ActiveTrend]] = defaultdict(list)
    for frequency in frequencies:
        if (
            frequency.sample_size <= 0
            or frequency.frequency < 0
            or frequency.frequency > frequency.sample_size
        ):
            raise ValueError("trend frequency must be between zero and sample size")
        if frequency.category == ElementCategory.AUDIO and is_generic_audio(frequency.value):
            continue
        current_relative = frequency.frequency / frequency.sample_size * 100
        key = (
            frequency.platform,
            frequency.category,
            normalize_value(frequency.value, frequency.category),
        )
        if not is_eligible(
            frequency.frequency,
            current_relative,
            key,
            minimum_occurrences=minimum_occurrences,
            history=history,
            daily_minimum=daily_minimum,
            stability_min_days=stability_min_days,
        ):
            continue
        previous = (
            previous_frequencies.get(key)
            if previous_frequencies is not None
            else None
        )
        is_new = previous is None or previous == 0
        growth = (
            None
            if is_new
            else ((current_relative - previous) / (previous + 1)) * 100
        )
        if (
            not include_non_growing
            and not is_new
            and (growth is None or growth <= 0)
        ):
            continue
        groups[(frequency.platform, frequency.category)].append(
            ActiveTrend(
                platform=frequency.platform,
                category=frequency.category,
                value=frequency.value,
                frequency=frequency.frequency,
                relative_frequency=current_relative,
                growth_rate_percent=growth,
                is_new=is_new,
                collected_on=frequency.collected_on,
            )
        )

    # New items sort first, then growing by descending TGR, then non-growing
    # (TGR zero or negative) by descending TGR. Every item admitted by
    # include_non_growing is therefore strictly later than every new or growing
    # item, so it can only occupy a slot they left empty and the ranks of
    # already-ranked items never move. That invariant depends on the admitted
    # set being exactly {not is_new, growth <= 0}; relaxing is_eligible would
    # break it. The order here must stay identical to the rank window in
    # publish_daily_snapshot.
    ranked: list[ActiveTrend] = []
    for key in sorted(groups, key=lambda value: (value[0].value, value[1].value)):
        candidates = groups[key]
        candidates.sort(
            key=lambda trend: (
                not trend.is_new,
                -(trend.frequency if trend.is_new else trend.growth_rate_percent or 0),
                -trend.frequency,
                normalize_value(trend.value, trend.category),
            )
        )
        ranked.extend(candidates[:limit_per_category])
    return tuple(ranked)


def trend_status(trend: ActiveTrend) -> str:
    if trend.is_new or trend.growth_rate_percent is None:
        return "New"
    if trend.growth_rate_percent > 0:
        return "Growing"
    if trend.growth_rate_percent < 0:
        return "Declining"
    return "Steady"


async def score_platform_fit(
    post: VideoPost,
    active_trends: Sequence[ActiveTrend],
    *,
    keyword_matcher: KeywordMatcher,
    minimum_elements: int = 3,
) -> PlatformFitScore | None:
    elements = post.elements()
    if len(elements) < minimum_elements:
        return None

    trends_by_category: dict[ElementCategory, list[ActiveTrend]] = defaultdict(list)
    for trend in active_trends:
        if trend.platform == post.platform:
            trends_by_category[trend.category].append(trend)

    matched_by_category: Counter[ElementCategory] = Counter()
    total_by_category: Counter[ElementCategory] = Counter()
    results: list[ElementResult] = []
    for element in elements:
        total_by_category[element.category] += 1
        element_value = element.normalized_value
        candidates = trends_by_category.get(element.category, ())
        matched_trend: str | None = None
        if element.category == ElementCategory.KEYWORD:
            values = [trend.value for trend in candidates]
            if not values:
                matched = False
            elif hasattr(keyword_matcher, "match"):
                matched_trend = await keyword_matcher.match(element_value, values)
                matched = matched_trend is not None
            else:
                matched = await keyword_matcher.matches_any(element_value, values)
        elif element.category == ElementCategory.AUDIO:
            matched_trend = next(
                (t.value for t in candidates if audio_matches(element.value, t.value)), None
            )
            matched = matched_trend is not None
        else:
            matched_trend = next(
                (
                    t.value
                    for t in candidates
                    if element_value == normalize_value(t.value, t.category)
                ),
                None,
            )
            matched = matched_trend is not None
        if matched:
            matched_by_category[element.category] += 1
        trend_obj = next((t for t in candidates if t.value == matched_trend), None) if matched_trend else None
        results.append(
            ElementResult(
                element.category,
                element.value,
                matched,
                matched_trend,
                trend_status(trend_obj) if trend_obj else None,
                trend_obj.growth_rate_percent if trend_obj else None,
            )
        )

    category_scores = tuple(
        CategoryFitScore(
            category=category,
            matched_elements=matched_by_category[category],
            total_elements=count,
            score=matched_by_category[category] / count * 100,
        )
        for category, count in sorted(
            total_by_category.items(), key=lambda item: item[0].value
        )
    )
    matched_count = sum(matched_by_category.values())
    total_count = sum(total_by_category.values())
    return PlatformFitScore(
        platform=post.platform,
        matched_elements=matched_count,
        total_elements=total_count,
        score=matched_count / total_count * 100,
        category_scores=category_scores,
        element_results=tuple(results),
    )
