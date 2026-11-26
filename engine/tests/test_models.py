from datetime import UTC, datetime

from percepta.models import (
    ElementCategory,
    Platform,
    normalize_post,
    normalize_value,
)


NOW = datetime(2026, 10, 19, 12, tzinfo=UTC)


def test_normalize_post_accepts_common_apify_shapes_and_limits_metadata():
    post = normalize_post(
        {
            "videoId": "video-1",
            "createTimeISO": "2026-10-18T12:00:00Z",
            "desc": "A caption #Food",
            "music": {"title": "Original Sound", "artist": "Artist One"},
            "hashtags": ["Food", "#food", "Recipe", "Dinner", "QuickMeal", "Extra"],
            "keywords": ["home cooking", "Dinner", "meal prep", "easy", "recipe", "extra"],
            "category": "Cooking",
        },
        Platform.TIKTOK,
        now=NOW,
    )

    assert post is not None
    assert post.post_id == "video-1"
    assert post.content_category == "cooking"
    assert post.audio_title == "Original Sound"
    assert post.audio_artist == "Artist One"
    assert post.elements()[0].value == "Original Sound — Artist One"
    assert post.hashtags == ("Food", "Recipe", "Dinner", "QuickMeal", "Extra")
    assert post.keywords == ("home cooking", "Dinner", "meal prep", "easy", "recipe")
    assert len(post.elements()) == 11


def test_normalize_post_rejects_missing_ids_and_out_of_window_posts():
    assert normalize_post(
        {"createTime": 1792400000, "text": "no id"},
        Platform.INSTAGRAM_REELS,
        now=NOW,
    ) is None
    assert normalize_post(
        {
            "id": "old",
            "createTimeISO": "2026-10-01T00:00:00Z",
        },
        Platform.TIKTOK,
        now=NOW,
    ) is None


def test_normalize_post_handles_epoch_milliseconds_and_caption_hashtags():
    post = normalize_post(
        {
            "id": "reel-1",
            "timestamp": 1792500000000,
            "caption": "Weekend plans #Travel #travel",
            "musicName": "Road Trip",
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )

    assert post is None

    recent = normalize_post(
        {
            "id": "reel-2",
            "timestamp": int(datetime(2026, 10, 18, tzinfo=UTC).timestamp() * 1000),
            "caption": "Weekend plans #Travel #travel",
            "musicName": "Road Trip",
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )
    assert recent is not None
    assert recent.hashtags == ("Travel",)
    assert recent.audio_title == "Road Trip"
    assert recent.audio_artist is None


def test_normalize_post_accepts_tiktok_actor_uploaded_at_timestamp():
    uploaded_at = int(datetime(2026, 10, 18, 12, tzinfo=UTC).timestamp())
    post = normalize_post(
        {
            "id": "tiktok-uploaded-at",
            "uploadedAt": uploaded_at,
            "hashtags": ["trend"],
        },
        Platform.TIKTOK,
        now=NOW,
    )

    assert post is not None
    assert post.published_at == datetime(2026, 10, 18, 12, tzinfo=UTC)


def test_instagram_actor_reel_shape_extracts_music_info_title():
    post = normalize_post(
        {
            "id": "instagram-reel-1",
            "timestamp": "2026-10-18T12:00:00Z",
            "caption": "A reel caption #travel",
            "musicInfo": {
                "artist_name": "Creator",
                "song_name": "Original audio",
            },
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )

    assert post is not None
    assert post.audio_title == "Original audio"
    assert post.audio_artist == "Creator"
    assert post.hashtags == ("travel",)
    assert post.keywords


def test_instagram_search_actor_output_shape_normalizes_audio_and_shortcode():
    post = normalize_post(
        {
            "shortcode": "reel-shortcode",
            "taken_at": "2026-10-18T12:00:00Z",
            "caption": "A recent reel #travel",
            "audio_title": "Original audio",
            "audio_artist": "Artist Two",
            "hashtags": ["travel"],
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )

    assert post is not None
    assert post.post_id == "reel-shortcode"
    assert post.published_at == datetime(2026, 10, 18, 12, tzinfo=UTC)
    assert post.audio_title == "Original audio"
    assert post.audio_artist == "Artist Two"
    assert post.hashtags == ("travel",)


def test_actor_music_title_and_artist_fields_are_normalized():
    post = normalize_post(
        {
            "id": "instagram-music-1",
            "timestamp": "2026-10-18T12:00:00Z",
            "musicTitle": "Sample Track",
            "musicArtist": "Sample Artist",
        },
        Platform.INSTAGRAM_REELS,
        now=NOW,
    )

    assert post is not None
    assert post.audio_title == "Sample Track"
    assert post.audio_artist == "Sample Artist"
    assert post.elements()[0].value == "Sample Track — Sample Artist"


def test_element_normalization_is_casefolded_and_category_aware():
    assert normalize_value("#Café   Time", ElementCategory.HASHTAG) == "café time"
    assert normalize_value("Café   Time", ElementCategory.KEYWORD) == "café time"


def test_caption_keywords_skip_filler_words_but_keep_phrases():
    from percepta.models import extract_caption_keywords

    keywords = extract_caption_keywords(
        "All the small things para sa mga small business, make it today lahat"
    )
    assert "all" not in keywords
    assert "small" not in keywords
    assert "para" not in keywords
    assert "make" not in keywords
    assert "today" not in keywords
    assert "small business" in keywords
