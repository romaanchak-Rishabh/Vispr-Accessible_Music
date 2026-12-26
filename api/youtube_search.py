"""POST /api/youtube_search - YouTube search for opt-in DJ discovery.

Prefers the official YouTube Data API v3 when YOUTUBE_API_KEY is configured.
If no official key is present (or the official request fails), falls back to the
existing server-side RapidAPI search provider used by the main app's search
(`/api/search_v2`, requires RAPIDAPI_KEY). Returns factual video metadata for
user review/selection only: no download, no auto-play, no scraping code here.

Results are filtered to individual songs: explicit multi-song compilation titles
and non-song greeting/status uploads are dropped; softer cues (playlist, best of,
hits, mix...) only reject when duration corroborates long-form content. Duration
alone never rejects a result, so long individual songs remain valid. Requests
that clearly ask for New Year or Christmas songs only keep titles that mention
that occasion, so unrelated tracks are not returned.
"""

from __future__ import annotations

import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from _security import cors_headers, empty_response, json_response, rate_limit, read_json_body, reject_disallowed_origin

YOUTUBE_SEARCH_URL = "https://www.googleapis.com/youtube/v3/search"
YOUTUBE_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
TIMEOUT_SEC = 10
MAX_PROVIDER_BYTES = 128 * 1024
MAX_QUERY_CHARS = 120
MAX_RESULTS = 8

# Detect multi-song compilations WITHOUT treating duration as proof.
# A legitimate single song can be long (e.g. Hanuman Chalisa, bhajans/mantras,
# classical or progressive-rock pieces), so duration alone never rejects a result.
#
# Hard cues: titles that explicitly describe a multi-song video (top-N lists,
# jukeboxes, mashups, medleys, "N songs", "N hours", full albums...). Rejected
# regardless of length.
_HARD_COMPILATION_PATTERNS = (
    r"\btop\s+\d+\b",
    r"\btop\s+(?:[\w'&-]+\s+){0,3}songs\b",
    r"\bjukebox\b",
    r"\bmashups?\b",
    r"\bmixtape\b",
    r"\bmegamix\b",
    r"\bmedley\b",
    r"\bcompilations?\b",
    r"\bfull\s+album\b",
    r"\b(?:best|greatest)\s+(?:[\w'&-]+\s+){0,3}songs\b",
    r"\b\d+(?:\.\d+)?\s*(?:hours?|hrs?)\b",
    r"\b(?:songs?|music)\s+(?:19|20)\d{2}\b",
    r"\b\d+\s+(?:[\w'&-]+\s+){0,3}songs\b",
    r"\ball[\s-]?time\s+(?:greatest|best|hits|classics|favourites|favorites|songs)\b",
)
# Non-song uploads (greeting cards, countdown/wish videos, status clips) are not
# individual songs even when they are short.
_NON_SONG_PATTERNS = (
    r"\bwishes\b",
    r"\bgreeting(?:s)?\s+video\b",
    r"\b(?:celebration|countdown|status|whatsapp)\s+video\b",
    r"\bcountdown\s+with\s+music\b",
    r"\bwhatsapp\s+status\b",
    r"\bvoice\s+over\b",
)
# Soft cues: words that can appear in a real single-song title ("Best of You",
# "Nonstop" by Drake, "Hits Different", "Playlist"...). They are only treated as
# compilation evidence when the provider's duration also says long-form
# (>= SOFT_COMPILATION_MIN_DURATION_SEC). If duration is unknown, keep the track.
_SOFT_COMPILATION_PATTERNS = (
    r"\bplaylist\b",
    r"\bnon[\s-]?stop\b",
    r"\bbest\s+of\b",
    r"\bgreatest\s+hits\b",
    r"\bcollection\b",
    r"\bcontinuous\b",
    r"\bhits\b",
    r"\bsongs\b",
    r"\bmix\b",
    r"\bbest\s+(?:[\w'&-]+\s+){0,4}music\b",
)
SOFT_COMPILATION_MIN_DURATION_SEC = 1200
_HARD_COMPILATION_RE = re.compile(
    "|".join(_HARD_COMPILATION_PATTERNS + _NON_SONG_PATTERNS), re.IGNORECASE
)
_SOFT_COMPILATION_RE = re.compile("|".join(_SOFT_COMPILATION_PATTERNS), re.IGNORECASE)

# Broad requests like "christmas songs" are ranked mostly by hour-long
# compilations. When the base query yields too few individual songs, these
# extra phrasings surface official audio/video uploads of single songs.
_SUPPLEMENTAL_QUERY_SUFFIXES = (" official audio", " official video")
_QUERY_ALREADY_QUALIFIED = ("official", "audio", "video", "lyrics", "live", "remix", "cover")


def _supplemental_queries(query: str) -> list[str]:
    lower = query.lower()
    if any(term in lower for term in _QUERY_ALREADY_QUALIFIED):
        return []
    out: list[str] = []
    for suffix in _SUPPLEMENTAL_QUERY_SUFFIXES:
        variant = _clean_query(f"{query}{suffix}")
        if variant and variant.lower() != lower:
            out.append(variant)
    return out


def has_hard_compilation_cue(title: object) -> bool:
    return isinstance(title, str) and _HARD_COMPILATION_RE.search(title) is not None


def has_soft_compilation_cue(title: object) -> bool:
    return isinstance(title, str) and _SOFT_COMPILATION_RE.search(title) is not None


def is_single_song_title(title: object) -> bool:
    """True unless the title explicitly describes a multi-song compilation or
    a non-song greeting/status/countdown upload.

    Only hard textual cues are used here (no duration is available). Providers
    that know a video's duration should call `is_single_song` so soft cues can
    be corroborated by long-form length.
    """
    if not isinstance(title, str) or not title.strip():
        return False
    return _HARD_COMPILATION_RE.search(title) is None


def is_single_song(title: object, duration_sec: object = None) -> bool:
    """True for an individual song, judging mainly from title wording.

    Duration alone never rejects a result. Soft cues (e.g. "Best of", "Nonstop",
    "Playlist") reject only when the duration also confirms long-form content
    (>= SOFT_COMPILATION_MIN_DURATION_SEC); a short or unknown-duration track
    with such a title is kept.
    """
    if not is_single_song_title(title):
        return False
    if has_soft_compilation_cue(title) and isinstance(duration_sec, (int, float)) and not isinstance(duration_sec, bool):
        if duration_sec >= SOFT_COMPILATION_MIN_DURATION_SEC:
            return False
    return True


# Strong seasonal themes: when a query explicitly asks for one of these, results
# must actually mention it (in English or common localized phrasing) rather than
# being loosely related "vibe" picks. Non-themed queries are never filtered here.
_THEME_TRIGGERS = {
    "new_year": re.compile(
        r"\bnew[\s-]?year(?:'?s)?\b|\bnaya+\s*sa+l\b|\bnaye\s+saal\b|\bnawa\s+saal\b|"
        r"\bauld\s+lang\s+syne\b|नया\s*साल|नये\s*साल|नववर्ष|नव\s*वर्ष|año\s+nuevo|ano\s+novo",
        re.IGNORECASE,
    ),
    "christmas": re.compile(r"\bchristmas\b|\bxmas\b|\bnoel\b|\bcarol(?:s)?\b", re.IGNORECASE),
}
_THEME_TITLE_RES = {
    "new_year": re.compile(
        r"new[\s-]?year(?:'?s)?|\bauld\s+lang\s+syne\b|\bnaya+\s*sa+l\b|\bnaye\s+saal\b|"
        r"\bnawa\s+saal\b|\bnav\s*(?:varsh|avarsh)\b|नया\s*साल|नये\s*साल|नववर्ष|नव\s*वर्ष|"
        r"año\s+nuevo|ano\s+novo|nouvel\s+an|neujahr|capodanno|nowy\s+rok|silvester",
        re.IGNORECASE,
    ),
    "christmas": re.compile(
        r"christmas|xmas|\bsanta\b|\bjingle\b|\bnoel\b|\bcarol(?:s)?\b|"
        r"\bsilent\s+night\b|\bholy\s+night\b|\bfeliz\s+navidad\b|\bmerry\b|"
        r"let\s+it\s+snow|winter\s+wonderland|most\s+wonderful\s+time\s+of\s+the\s+year",
        re.IGNORECASE,
    ),
}


def query_themes(query: object) -> list[str]:
    if not isinstance(query, str) or not query.strip():
        return []
    return [theme for theme, trigger in _THEME_TRIGGERS.items() if trigger.search(query)]


def matches_requested_theme(title: object, query: object) -> bool:
    """True when no strong theme was requested or the title matches that theme."""
    themes = query_themes(query)
    if not themes:
        return True
    if not isinstance(title, str) or not title:
        return False
    return any(_THEME_TITLE_RES[theme].search(title) for theme in themes)


def _merge_results(
    target: list[dict[str, Any]], seen: set[str], obj: object, max_results: int, query: object = None
) -> None:
    if not isinstance(obj, dict):
        return
    raw = obj.get("results")
    if not isinstance(raw, list):
        return
    for r in raw:
        if len(target) >= max_results:
            return
        if not isinstance(r, dict):
            continue
        vid = r.get("videoId")
        if not isinstance(vid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid) or vid in seen:
            continue
        if not is_single_song(r.get("title")):
            continue
        if not matches_requested_theme(r.get("title"), query):
            continue
        seen.add(vid)
        target.append(r)


def _clean_query(value: object) -> str:
    if not isinstance(value, str):
        return ""
    cleaned = "".join(ch if ch >= " " else " " for ch in value)
    return " ".join(cleaned.split())[:MAX_QUERY_CHARS].strip()


def _read_body(resp: Any, *, max_bytes: int = MAX_PROVIDER_BYTES) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = resp.read(min(8192, max_bytes - total + 1))
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise ValueError("provider response too large")
        chunks.append(chunk)
    return b"".join(chunks)


_ISO_DURATION_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$")


def _parse_iso8601_duration(value: object) -> int | None:
    """Parse YouTube contentDetails.duration (e.g. PT1H2M3S) into seconds."""
    if not isinstance(value, str):
        return None
    m = _ISO_DURATION_RE.fullmatch(value.strip())
    if not m or not any(g is not None for g in m.groups()):
        return None
    days, hours, minutes, seconds = (float(x) if x else 0.0 for x in m.groups())
    total = int(days * 86400 + hours * 3600 + minutes * 60 + seconds)
    return total if total > 0 else None


def _fetch_official_durations(ids: list[str], *, key: str) -> dict[str, int]:
    """Best-effort durations for soft-cue candidates via official videos.list.

    Fail-open: any error returns whatever was already resolved (possibly none),
    and unknown durations never reject a track.
    """
    out: dict[str, int] = {}
    unique = list(dict.fromkeys(i for i in ids if isinstance(i, str) and re.fullmatch(r"[A-Za-z0-9_-]{11}", i)))
    for start in range(0, len(unique), 50):
        chunk = unique[start:start + 50]
        params = {"part": "contentDetails", "id": ",".join(chunk), "key": key}
        url = YOUTUBE_VIDEOS_URL + "?" + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={"Accept": "application/json"}, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
                payload = json.loads(_read_body(resp).decode("utf-8"))
        except Exception:
            return out
        items = payload.get("items") if isinstance(payload, dict) else None
        if not isinstance(items, list):
            continue
        for item in items:
            if not isinstance(item, dict):
                continue
            vid = item.get("id")
            if not isinstance(vid, str) or vid not in chunk:
                continue
            details = item.get("contentDetails") if isinstance(item.get("contentDetails"), dict) else {}
            dur = _parse_iso8601_duration(details.get("duration"))
            if dur is not None:
                out[vid] = dur
    return out


def _search_official(query: str, *, key: str, published_after: str | None = None, max_results: int = MAX_RESULTS) -> tuple[int, dict[str, Any]]:
    # Request extra candidates since compilation/playlist videos are filtered out.
    fetch_limit = min(25, max(max_results * 3, max_results))
    params = {
        "part": "snippet",
        "type": "video",
        "videoEmbeddable": "true",
        "safeSearch": "moderate",
        "maxResults": str(fetch_limit),
        "q": query,
        "key": key,
    }
    if published_after:
        params["publishedAfter"] = published_after
    url = YOUTUBE_SEARCH_URL + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"Accept": "application/json"}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
            payload = json.loads(_read_body(resp).decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (400, 403):
            return 502, {"error": "YouTube search request was rejected by the official API."}
        if e.code == 429:
            return 429, {"error": "YouTube search is rate-limited. Try again later."}
        return 502, {"error": "YouTube search is unavailable."}
    except ValueError:
        return 502, {"error": "YouTube search response was too large."}
    except Exception:
        return 504, {"error": "YouTube search request timed out or failed."}

    items = payload.get("items") if isinstance(payload, dict) else None
    candidates: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    if isinstance(items, list):
        for item in items:
            if not isinstance(item, dict):
                continue
            id_obj = item.get("id")
            snippet = item.get("snippet")
            if not isinstance(id_obj, dict) or not isinstance(snippet, dict):
                continue
            video_id = id_obj.get("videoId")
            if not isinstance(video_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id) or video_id in seen_ids:
                continue
            title = snippet.get("title") if isinstance(snippet.get("title"), str) else ""
            channel = snippet.get("channelTitle") if isinstance(snippet.get("channelTitle"), str) else ""
            published = snippet.get("publishedAt") if isinstance(snippet.get("publishedAt"), str) else ""
            clean_title = " ".join(title.split())[:200]
            if not clean_title or not is_single_song_title(clean_title):
                continue
            seen_ids.add(video_id)
            thumb = ""
            thumbs = snippet.get("thumbnails")
            if isinstance(thumbs, dict):
                for k in ("medium", "default", "high"):
                    v = thumbs.get(k)
                    if isinstance(v, dict) and isinstance(v.get("url"), str):
                        thumb = v["url"]
                        break
            candidates.append({
                "videoId": video_id,
                "title": clean_title,
                "artist": " ".join(channel.split())[:200],
                "publishedAt": published[:40],
                "thumbnailUrl": thumb[:500],
                "source": "youtube",
            })
    # Soft-cue titles ("Best of...", "Nonstop", "Playlist"...) are only
    # compilation evidence when the real duration confirms long-form length.
    soft_ids = [c["videoId"] for c in candidates if has_soft_compilation_cue(c["title"])]
    durations = _fetch_official_durations(soft_ids, key=key) if soft_ids else {}
    results = [c for c in candidates if is_single_song(c["title"], durations.get(c["videoId"]))]
    return 200, {"results": results[:max_results], "source": "youtube_data_api_v3"}


def _search_rapidapi(query: str, *, max_results: int = MAX_RESULTS) -> tuple[int, dict[str, Any]]:
    """Fallback to the existing RapidAPI search provider used by `/api/search_v2`."""
    if not (os.environ.get("RAPIDAPI_KEY") or "").strip():
        return 503, {"error": "YouTube search is not configured on the server. Set YOUTUBE_API_KEY (official) or RAPIDAPI_KEY (existing search provider) to enable search."}
    try:
        import sys

        v2_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "v2")
        if v2_dir not in sys.path:
            sys.path.insert(0, v2_dir)
        from search import search_youtube  # type: ignore[import-not-found]

        # Fetch extra candidates so filtering out compilations still fills the limit.
        fetch_limit = min(20, max(max_results * 3, max_results))
        raw_results = search_youtube(query, limit=fetch_limit)
    except Exception:
        return 502, {"error": "YouTube search is unavailable."}
    results = []
    seen: set[str] = set()
    for r in raw_results or []:
        video_id = str(getattr(r, "id", "") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id) or video_id in seen:
            continue
        title = " ".join(str(getattr(r, "title", "") or "").split())[:200]
        duration = getattr(r, "duration", None)
        if not title or not is_single_song(title, duration):
            continue
        seen.add(video_id)
        results.append({
            "videoId": video_id,
            "title": title,
            "artist": " ".join(str(getattr(r, "uploader", "") or "").split())[:200],
            "publishedAt": "",
            "thumbnailUrl": str(getattr(r, "thumbnail", "") or "")[:500],
            "source": "youtube",
        })
        if len(results) >= max_results:
            break
    return 200, {"results": results, "source": "rapidapi_youtube_search"}


def _search(query: str, *, published_after: str | None = None, max_results: int = MAX_RESULTS) -> tuple[int, dict[str, Any]]:
    official_key = (os.environ.get("YOUTUBE_API_KEY") or os.environ.get("YOUTUBE_DATA_API_KEY") or "").strip()
    provider = None
    if official_key:
        status, obj = _search_official(query, key=official_key, published_after=published_after, max_results=max_results)
        if status == 200:
            provider = lambda q, m: _search_official(q, key=official_key, published_after=published_after, max_results=m)
        elif (os.environ.get("RAPIDAPI_KEY") or "").strip():
            # Official key rejected/timed out: fall back to the existing provider if available.
            fb_status, fb_obj = _search_rapidapi(query, max_results=max_results)
            if fb_status == 200:
                status, obj = fb_status, fb_obj
                provider = lambda q, m: _search_rapidapi(q, max_results=m)
            else:
                return status, obj
        else:
            return status, obj
    else:
        status, obj = _search_rapidapi(query, max_results=max_results)
        if status == 200:
            provider = lambda q, m: _search_rapidapi(q, max_results=m)
    if status != 200 or provider is None:
        return status, obj

    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    _merge_results(results, seen, obj, max_results, query)
    source = obj.get("source") or "youtube_search"
    if len(results) < max_results:
        for variant in _supplemental_queries(query):
            try:
                v_status, v_obj = provider(variant, max_results)
            except Exception:
                break
            if v_status != 200:
                # Rate-limited/error on an optional extra query: keep the primary results.
                break
            _merge_results(results, seen, v_obj, max_results, query)
            if len(results) >= max_results:
                break
    return 200, {"results": results, "source": source}


def app(environ, start_response):
    cors = cors_headers(environ, methods="POST, OPTIONS", headers="Content-Type, X-Auth-Token")
    if environ.get("REQUEST_METHOD") == "OPTIONS":
        status, headers, body = empty_response(204, cors=cors)
        start_response(status, headers)
        return [body]
    if reject_disallowed_origin(environ):
        status, headers, body = json_response(403, {"error": "origin not allowed"}, cors=cors)
        start_response(status, headers)
        return [body]
    if environ.get("REQUEST_METHOD") != "POST":
        status, headers, body = json_response(405, {"error": "method not allowed"}, cors=cors)
        start_response(status, headers)
        return [body]
    if not rate_limit(environ, bucket="youtube_search", limit=10, window_sec=60):
        status, headers, body = json_response(429, {"error": "Too many requests. Please wait a moment."}, cors=cors)
        start_response(status, headers)
        return [body]
    payload = read_json_body(environ, max_bytes=4 * 1024)
    if payload is None:
        status, headers, body = json_response(400, {"error": "invalid request body"}, cors=cors)
        start_response(status, headers)
        return [body]
    query = _clean_query(payload.get("query"))
    if not query:
        status, headers, body = json_response(400, {"error": "missing query"}, cors=cors)
        start_response(status, headers)
        return [body]
    # Optional recency filter (official API parameter). Only allow simple values.
    recency = payload.get("recency")
    published_after = None
    if recency == "week":
        published_after = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 7 * 24 * 3600))
    elif recency == "month":
        published_after = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - 30 * 24 * 3600))
    status_code, obj = _search(query, published_after=published_after)
    status, headers, body = json_response(status_code, obj, cors=cors)
    start_response(status, headers)
    return [body]
