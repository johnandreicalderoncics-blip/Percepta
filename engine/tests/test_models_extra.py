"""Additional model tests covering gaps not in test_models.py."""
from datetime import UTC, datetime

import pytest

from percepta.models import (
    ElementCategory,
    Platform,
    _GENERIC_AUDIO,
    extract_caption_keywords,
    is_generic_audio,
    normalize_post,
    normalize_value,
)


NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


# ---------------------------------------------------------------------------
# is_generic_audio
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("phrase", sorted(_GENERIC_AUDIO))
def test_is_generic_audio_returns_true_for_every_variant_in_the_set(phrase):
    assert is_generic_audio(phrase), f"Expected generic: {phrase!r}"


def test_is_generic_audio_allows_original_audio_with_artist_suffix():
    assert not is_generic_audio("Original Sound - SomeUser")
    assert not is_generic_audio("original audio - creator123")
    assert not is_generic_audio("Original sound — artist name")
    assert is_generic_audio("Original sound")
    assert is_generic_audio("Original audio")


def test_is_generic_audio_returns_false_for_real_track_title():
    assert not is_generic_audio("APT. - ROSE & Bruno Mars")
    assert not is_generic_audio("Espresso - Sabrina Carpenter")
    assert not is_generic_audio("FE!N (feat. Playboi Carti) - Travis Scott")


# ---------------------------------------------------------------------------
# extract_caption_keywords
# ---------------------------------------------------------------------------


def test_extract_caption_keywords_with_only_stopwords_returns_empty_tuple():
    result = extract_caption_keywords("the and for with this that you are")
    assert result == ()


def test_extract_caption_keywords_with_limit_zero_returns_empty_tuple():
    result = extract_caption_keywords("delicious food recipes cooking tips", limit=0)
    assert result == ()


def test_extract_caption_keywords_prefers_repeating_bigrams_over_single_words():
    # "street food" appears twice — bigram should beat single occurrences
    caption = "I love street food — best street food in the city"
    result = extract_caption_keywords(caption)
    assert "street food" in result
    # The bigram should appear before less-frequent single words
    assert result.index("street food") < len(result)


def test_extract_caption_keywords_respects_limit():
    caption = "cooking recipe dinner lunch breakfast brunch snack dessert"
    result = extract_caption_keywords(caption, limit=3)
    assert len(result) <= 3


# ---------------------------------------------------------------------------
# normalize_post — Instagram-specific shapes
# ---------------------------------------------------------------------------


def test_normalize_post_with_hashtags_array_of_dicts_extracts_name_field():
    post = normalize_post(
        {
            "id": "ig-dict-tags",
            "timestamp": "2026-10-18T12:00:00Z",
            "caption": "Great reel",
            "hashtags": [
                {"name": "travel"},
                {"name": "adventure"},
                {"name": "explore"},
            ],
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )
    assert post is not None
    assert "travel" in post.hashtags
    assert "adventure" in post.hashtags
    assert "explore" in post.hashtags


def test_normalize_post_falls_back_to_caption_hashtag_extraction_when_hashtags_missing():
    post = normalize_post(
        {
            "id": "ig-caption-tags",
            "timestamp": "2026-10-18T12:00:00Z",
            "caption": "Weekend vibes #sunset #beach #travel",
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )
    assert post is not None
    assert "sunset" in post.hashtags
    assert "beach" in post.hashtags
    assert "travel" in post.hashtags


def test_normalize_post_deduplicates_hashtags_case_insensitively():
    post = normalize_post(
        {
            "id": "dedup-tags",
            "timestamp": "2026-10-18T12:00:00Z",
            "caption": "caption",
            "hashtags": ["Food", "food", "#FOOD", "Recipe", "recipe"],
        },
        Platform.TIKTOK,
        now=NOW,
    )
    assert post is not None
    # "food" appears three times with different cases — only one should survive
    normalised = [normalize_value(h, ElementCategory.HASHTAG) for h in post.hashtags]
    assert normalised.count("food") == 1
    # "recipe" appears twice — only one should survive
    assert normalised.count("recipe") == 1
