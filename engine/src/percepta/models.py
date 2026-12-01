from __future__ import annotations

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from enum import StrEnum
from typing import Any, Mapping


class Platform(StrEnum):
    TIKTOK = "tiktok"
    INSTAGRAM_REELS = "instagram_reels"


class ElementCategory(StrEnum):
    AUDIO = "audio"
    HASHTAG = "hashtag"
    KEYWORD = "keyword"


@dataclass(frozen=True)
class MetadataElement:
    category: ElementCategory
    value: str

    @property
    def normalized_value(self) -> str:
        return normalize_value(self.value, self.category)


@dataclass(frozen=True)
class VideoPost:
    platform: Platform
    post_id: str
    published_at: datetime
    caption: str
    content_category: str
    audio_title: str | None
    hashtags: tuple[str, ...]
    keywords: tuple[str, ...]
    audio_artist: str | None = None

    def elements(self) -> tuple[MetadataElement, ...]:
        elements: list[MetadataElement] = []
        if self.audio_title:
            audio_value = self.audio_title
            if self.audio_artist:
                audio_value = f"{audio_value} — {self.audio_artist}"
            elements.append(
                MetadataElement(ElementCategory.AUDIO, audio_value)
            )
        elements.extend(
            MetadataElement(ElementCategory.HASHTAG, value)
            for value in self.hashtags[:5]
        )
        elements.extend(
            MetadataElement(ElementCategory.KEYWORD, value)
            for value in self.keywords[:5]
        )
        unique: dict[tuple[ElementCategory, str], MetadataElement] = {}
        for element in elements:
            normalized = element.normalized_value
            if normalized:
                unique[(element.category, normalized)] = element
        return tuple(unique.values())


@dataclass(frozen=True)
class TrendFrequency:
    platform: Platform
    category: ElementCategory
    value: str
    frequency: int
    sample_size: int
    collected_on: date


def normalize_value(value: str, category: ElementCategory | None = None) -> str:
    normalized = unicodedata.normalize("NFKC", value).strip().casefold()
    if category == ElementCategory.HASHTAG:
        normalized = normalized.lstrip("#")
    normalized = re.sub(r"\s+", " ", normalized)
    return normalized



_AUDIO_SEPARATORS = (" — ", " - ", " – ")


def _audio_title(value: str) -> str:
    for sep in _AUDIO_SEPARATORS:
        if sep in value:
            return value.split(sep, 1)[0].strip()
    return value


def _is_generic_audio_title(value: str) -> bool:
    return (
        value in _GENERIC_AUDIO
        or value.startswith("original sound")
        or value.startswith("original audio")
    )


_GENERIC_AUDIO = {
    "original audio",
    "original sound",
    "orihinal na tunog",
    "sonido original",
    "som original",
    "son original",
    "audio original",
    "suara asli",
}


def is_generic_audio(value: str) -> bool:
    normalized = normalize_value(value or "", ElementCategory.AUDIO)
    title = _audio_title(normalized)
    has_artist = any(
        separator in normalized
        and bool(normalized.split(separator, 1)[1].strip())
        for separator in _AUDIO_SEPARATORS
    )
    return _is_generic_audio_title(title) and not has_artist


def audio_matches(submitted: str, trend_value: str) -> bool:
    if is_generic_audio(submitted) or is_generic_audio(trend_value):
        return False
    mine = normalize_value(submitted, ElementCategory.AUDIO)
    theirs = normalize_value(trend_value, ElementCategory.AUDIO)
    if not mine or not theirs:
        return False
    if mine == theirs:
        return True
    if _is_generic_audio_title(_audio_title(mine)) or _is_generic_audio_title(
        _audio_title(theirs)
    ):
        return False
    return _audio_title(mine) == _audio_title(theirs)


def _first(item: Mapping[str, Any], *keys: str) -> Any:
    for key in keys:
        value = item.get(key)
        if value is not None and value != "":
            return value
    return None


def _as_text(value: Any) -> str | None:
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, (int, float)):
        return str(value)
    return None


def _published_at(item: Mapping[str, Any]) -> datetime | None:
    raw = _first(
        item,
        "publishedAt",
        "createTimeISO",
        "createdAt",
        "created_at",
        "createTime",
        "uploadedAt",
        "timestamp",
        "date",
        "taken_at",
        "takenAt",
    )
    if isinstance(raw, datetime):
        return raw.replace(tzinfo=UTC) if raw.tzinfo is None else raw.astimezone(UTC)
    if isinstance(raw, (int, float)):
        timestamp = float(raw)
        if timestamp > 10_000_000_000:
            timestamp /= 1000
        try:
            return datetime.fromtimestamp(timestamp, UTC)
        except (OverflowError, OSError, ValueError):
            return None
    if isinstance(raw, str):
        text = raw.strip()
        try:
            if text.isdigit():
                return _published_at({"timestamp": int(text)})
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
            return parsed.replace(tzinfo=UTC) if parsed.tzinfo is None else parsed.astimezone(UTC)
        except ValueError:
            return None
    return None


def _sequence_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [part.strip() for part in value.split(",") if part.strip()]
    if not isinstance(value, (list, tuple)):
        return []
    result: list[str] = []
    for item in value:
        if isinstance(item, str):
            text = item.strip()
        elif isinstance(item, Mapping):
            text = _as_text(
                _first(item, "name", "title", "tag", "text", "value")
            ) or ""
        else:
            text = ""
        if text:
            result.append(text)
    return result


def _audio_artist_text(value: Any) -> str | None:
    if isinstance(value, Mapping):
        value = _first(
            value,
            "name",
            "artist_name",
            "artistName",
            "nickname",
            "username",
            "uniqueId",
        )
    return _as_text(value)


def _audio_fields(item: Mapping[str, Any]) -> tuple[str | None, str | None]:
    title_keys = (
        "title",
        "name",
        "musicName",
        "musicTitle",
        "audioName",
        "song_name",
        "songName",
    )
    artist_keys = (
        "artist",
        "artist_name",
        "artistName",
        "author",
        "author_name",
        "authorName",
        "musicAuthor",
        "musicArtist",
        "music_author",
        "creator",
        "creatorName",
    )
    containers = (
        "music",
        "audio",
        "sound",
        "musicMeta",
        "musicInfo",
        "audioInfo",
        "music_info",
        "audio_info",
    )
    for key in containers:
        music = item.get(key)
        if isinstance(music, Mapping):
            title = _as_text(_first(music, *title_keys))
            artist = _audio_artist_text(_first(music, *artist_keys))
            asset = _first(music, "music_asset_info", "musicAssetInfo")
            if isinstance(asset, Mapping):
                title = title or _as_text(_first(asset, *title_keys))
                artist = artist or _audio_artist_text(_first(asset, *artist_keys))
            if title:
                return title, artist
        elif isinstance(music, str) and music.strip():
            return music.strip(), None
    title = _as_text(
        _first(
            item,
            "audioTitle",
            "musicMeta.musicName",
            "musicName",
            "musicTitle",
            "audioName",
            "soundTitle",
            "music_title",
            "audio_title",
        )
    )
    artist = _audio_artist_text(
        _first(
            item,
            "artist",
            "artist_name",
            "artistName",
            "audioArtist",
            "author",
            "author_name",
            "authorName",
            "musicAuthor",
            "musicArtist",
            "music_author",
            "audio_artist",
            "musicInfo.artist_name",
        )
    )
    return title, artist


def _dedupe(values: list[str], category: ElementCategory) -> tuple[str, ...]:
    result: list[str] = []
    seen: set[str] = set()
    for value in values:
        normalized = normalize_value(value, category)
        if normalized and normalized not in seen:
            seen.add(normalized)
            result.append(value.strip())
    return tuple(result)


_CAPTION_STOPWORDS = {
    "about",
    "after",
    "again",
    "ako",
    "all",
    "also",
    "and",
    "ang",
    "ano",
    "any",
    "are",
    "aren",
    "bakit",
    "because",
    "been",
    "before",
    "being",
    "but",
    "can",
    "could",
    "dapat",
    "daw",
    "did",
    "didn",
    "din",
    "dito",
    "diyan",
    "does",
    "doesn",
    "don",
    "doon",
    "each",
    "even",
    "every",
    "for",
    "from",
    "ganito",
    "ganun",
    "get",
    "gonna",
    "got",
    "grabe",
    "guys",
    "had",
    "has",
    "have",
    "her",
    "here",
    "him",
    "hindi",
    "his",
    "how",
    "ikaw",
    "into",
    "isn",
    "ito",
    "its",
    "iyan",
    "iyong",
    "just",
    "kailan",
    "kami",
    "kapag",
    "kasi",
    "kaya",
    "kayo",
    "know",
    "kung",
    "lahat",
    "lang",
    "let",
    "lets",
    "like",
    "look",
    "lot",
    "lots",
    "many",
    "may",
    "meron",
    "mga",
    "more",
    "much",
    "naman",
    "namin",
    "natin",
    "need",
    "nga",
    "nila",
    "ninyo",
    "nito",
    "niya",
    "niyo",
    "not",
    "now",
    "nyo",
    "off",
    "okay",
    "one",
    "only",
    "opo",
    "our",
    "out",
    "paano",
    "pala",
    "para",
    "pero",
    "raw",
    "really",
    "rin",
    "saan",
    "sana",
    "see",
    "she",
    "should",
    "sila",
    "sino",
    "siya",
    "sobra",
    "some",
    "still",
    "sya",
    "talaga",
    "tapos",
    "tayo",
    "that",
    "thats",
    "the",
    "their",
    "them",
    "then",
    "there",
    "these",
    "they",
    "thing",
    "things",
    "this",
    "those",
    "three",
    "too",
    "two",
    "very",
    "via",
    "wala",
    "wanna",
    "want",
    "was",
    "wasn",
    "were",
    "what",
    "when",
    "where",
    "which",
    "who",
    "why",
    "will",
    "with",
    "won",
    "would",
    "yan",
    "yes",
    "yet",
    "you",
    "your",
    "yung",
}


_WEAK_SINGLE_WORDS = {
    "best",
    "big",
    "day",
    "first",
    "free",
    "full",
    "good",
    "great",
    "last",
    "made",
    "make",
    "makes",
    "making",
    "new",
    "nice",
    "small",
    "time",
    "today",
    "top",
    "way",
}


def extract_caption_keywords(caption: str, *, limit: int = 5) -> tuple[str, ...]:
    without_hashtags = re.sub(r"(?<!\w)#[\w]+", " ", caption, flags=re.UNICODE)
    tokens = [
        token.casefold()
        for token in re.findall(r"[^\W_]+", without_hashtags, flags=re.UNICODE)
        if len(token) >= 3 and token.casefold() not in _CAPTION_STOPWORDS
    ]
    if not tokens or limit <= 0:
        return ()

    candidates: Counter[str] = Counter(t for t in tokens if t not in _WEAK_SINGLE_WORDS)
    first_seen: dict[str, int] = {}
    for index, token in enumerate(tokens):
        first_seen.setdefault(token, index)
    for index in range(len(tokens) - 1):
        if tokens[index] in _WEAK_SINGLE_WORDS and tokens[index + 1] in _WEAK_SINGLE_WORDS:
            continue
        phrase = f"{tokens[index]} {tokens[index + 1]}"
        candidates[phrase] += 1
        first_seen.setdefault(phrase, index)

    ranked = sorted(
        candidates,
        key=lambda value: (
            -candidates[value],
            -len(value.split()),
            first_seen[value],
            value,
        ),
    )
    return tuple(ranked[:limit])


def complete_keywords(
    creator_keywords: Sequence[str], sources: Sequence[str], *, limit: int = 5
) -> tuple[str, ...]:
    chosen: list[str] = []
    seen: set[str] = set()

    def add(value: str) -> None:
        norm = normalize_value(value, ElementCategory.KEYWORD)
        if norm and norm not in seen and len(chosen) < limit:
            seen.add(norm)
            chosen.append(value.strip())

    for value in creator_keywords:
        add(value)
    for text in sources:
        if len(chosen) >= limit:
            break
        without_hashtags = re.sub(r"(?<!\w)#[\w]+", " ", text or "", flags=re.UNICODE)
        for token in re.findall(r"[^\W_]+", without_hashtags, flags=re.UNICODE):
            word = token.casefold()
            if len(word) >= 3 and word not in _CAPTION_STOPWORDS and word not in _WEAK_SINGLE_WORDS and not word.isdigit():
                add(word)
    return tuple(chosen)


def normalize_post(
    item: Mapping[str, Any],
    platform: Platform,
    *,
    now: datetime,
    lookback_days: int = 7,
) -> VideoPost | None:
    published_at = _published_at(item)
    now_utc = now.replace(tzinfo=UTC) if now.tzinfo is None else now.astimezone(UTC)
    if (
        published_at is None
        or published_at < now_utc - timedelta(days=lookback_days)
        or published_at > now_utc
    ):
        return None

    post_id = _as_text(
        _first(
            item,
            "id",
            "videoId",
            "shortCode",
            "shortcode",
            "aweme_id",
            "code",
            "url",
        )
    )
    if not post_id:
        return None

    caption = _as_text(
        _first(item, "caption", "text", "description", "desc", "title")
    ) or ""
    hashtag_values = _sequence_strings(_first(item, "hashtags", "hashTags", "tags"))
    if not hashtag_values:
        hashtag_values = re.findall(r"(?<!\w)#([\w]+)", caption, flags=re.UNICODE)

    keyword_values = _sequence_strings(
        _first(item, "keywords", "keyWords", "topics")
    )
    if not keyword_values:
        keyword_values = list(extract_caption_keywords(caption))
    category = _as_text(
        _first(item, "category", "contentCategory", "topic")
    ) or "uncategorized"

    audio_title, audio_artist = _audio_fields(item)
    return VideoPost(
        platform=platform,
        post_id=post_id,
        published_at=published_at,
        caption=caption,
        content_category=normalize_value(category) or "uncategorized",
        audio_title=audio_title,
        hashtags=_dedupe(hashtag_values, ElementCategory.HASHTAG)[:5],
        keywords=_dedupe(keyword_values, ElementCategory.KEYWORD)[:5],
        audio_artist=audio_artist,
    )
