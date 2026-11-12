from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from typing import Mapping, Protocol, Sequence

from percepta.models import (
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


def rank_active_trends(
    frequencies: Sequence[TrendFrequency],
    *,
    previous_frequencies: Mapping[TrendKey, float] | None,
    minimum_occurrences: int = 5,
    limit_per_category: int = 10,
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
        if frequency.frequency < minimum_occurrences:
            continue
        current_relative = frequency.frequency / frequency.sample_size * 100
        key = (
            frequency.platform,
            frequency.category,
            normalize_value(frequency.value, frequency.category),
        )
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
        if not is_new and (growth is None or growth <= 0):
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
    for element in elements:
        total_by_category[element.category] += 1
        element_value = element.normalized_value
        candidates = trends_by_category.get(element.category, ())
        if element.category == ElementCategory.KEYWORD:
            matched = (
                await keyword_matcher.matches_any(
                    element_value, [trend.value for trend in candidates]
                )
                if candidates
                else False
            )
        else:
            matched = any(
                element_value
                == normalize_value(trend.value, trend.category)
                for trend in candidates
            )
        if matched:
            matched_by_category[element.category] += 1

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
    )
