"""POST /api/gemini - server-side Gemini metadata extraction.

The Gemini API key is read from server environment only (never exposed to browser).
This endpoint is intentionally narrow: it only returns bounded song metadata JSON.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
import urllib.error
import urllib.request

from _security import (
    cors_headers,
    empty_response,
    json_response,
    rate_limit,
    read_json_body,
    reject_disallowed_origin,
)

API_BASE = "https://generativelanguage.googleapis.com/v1beta"
TIMEOUT_SEC = 12
GENERATE_TIMEOUT_SEC = 8
GENERATE_BUDGET_SEC = 20
MODEL_CACHE_TTL_SEC = 3600
MAX_TITLE = 300
MAX_UPLOADER = 200
MAX_DESC = 1500
MAX_TAGS = 20
MAX_TAG_LEN = 60

# Preference order used when the server has not pinned GEMINI_MODEL. Models
# that are no longer offered are simply skipped; the live model list is always
# consulted first so the integration keeps working across Gemini releases.
PREFERRED_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.8-flash",
    "gemini-3.8-flash-lite",
    "gemini-3.1-flash",
    "gemini-3.1-flash-lite",
    "gemini-3-flash",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-flash-latest",
    "gemini-flash-lite-latest",
)

_MODEL_CACHE: dict[str, tuple[float, list[str]]] = {}
_MODEL_LOCK = threading.Lock()
_MODEL_HEALTH: dict[str, float] = {}
_MODEL_HEALTH_TTL_SEC = 300


def _order_models(models: list[str]) -> list[str]:
    """Try recently failing/overloaded models after healthy ones for a short window."""
    now = time.time()
    healthy = [m for m in models if _MODEL_HEALTH.get(m, 0) <= now]
    cooling = [m for m in models if _MODEL_HEALTH.get(m, 0) > now]
    return healthy + cooling

SYSTEM_PROMPT = """You are a music metadata expert. Given a song title and any available context (artist, description, YouTube tags, etc.), return a JSON object with:

{
  "title": "corrected/clean song title",
  "artists": ["primary artist", "featured artist 1", "featured artist 2", ...],
  "album": "album name. If the song is from a movie/film, use the movie name as the album. If unknown, null",
  "year": 2024 or null,
  "genres": ["primary genre", "secondary genre", "more if needed"],
  "language": "primary language",
  "mood": "e.g. upbeat, melancholic, romantic, energetic, calm, sad, party, devotional",
  "tags": ["tag1", "tag2", ...],
  "isMashup": true/false,
  "isRemix": true/false,
  "remixer": "remixer/DJ name if remix, else null"
}

Rules:
- List ALL artists you can identify - primary, featured, duet partners, remixers, mashup creators. Be exhaustive.
- For mashups: list ALL artists from ALL songs in the mashup. Set isMashup: true. The mashup creator/editor goes in "remixer".
- For remixes: original artist first in artists array, remixer name in "remixer" field. Set isRemix: true.
- For live versions: keep original artist, note "live" in tags.
- For Bollywood/Indian: if the song is from a movie, the movie name IS the album.
- Genres: provide as many as accurately describe the song (at least 1, up to 4-5 if needed).
- Mood: identify the emotional tone of the song.
- Tags: freeform labels like "party", "road trip", "heartbreak", "wedding", "dance", "acoustic", etc.
- If unsure about a field, use null. Return ONLY the JSON, no explanation."""


def _clean_text(value: object, max_len: int) -> str:
    if not isinstance(value, str):
        return ""
    # Strip control chars, collapse whitespace, bound length.
    cleaned = "".join(ch for ch in value if ch >= " " or ch in "\n\t").strip()
    cleaned = " ".join(cleaned.split())
    return cleaned[:max_len]


def _clean_tags(value: object) -> list[str]:
    if not isinstance(value, list):
        return []
    out: list[str] = []
    for item in value[:MAX_TAGS]:
        if isinstance(item, str):
            t = _clean_text(item, MAX_TAG_LEN)
            if t:
                out.append(t)
    return out


def _extract_json(text: str) -> dict | None:
    # Gemini may wrap JSON in fences; scan for a balanced object.
    start = text.find("{")
    while start >= 0:
        depth = 0
        in_string = False
        escaped = False
        for i in range(start, len(text)):
            ch = text[i]
            if in_string:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == '"':
                    in_string = False
                continue
            if ch == '"':
                in_string = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    chunk = text[start : i + 1]
                    try:
                        obj = json.loads(chunk)
                    except Exception:
                        break
                    if isinstance(obj, dict):
                        return obj
                    break
        start = text.find("{", start + 1)
    return None


def _normalize_meta(raw: dict) -> dict:
    artists = raw.get("artists")
    genres = raw.get("genres")
    tags = raw.get("tags")
    year = raw.get("year")
    safe_year = year if isinstance(year, int) and not isinstance(year, bool) and 1800 <= year <= 2100 else None
    return {
        "title": _clean_text(raw.get("title"), MAX_TITLE),
        "artists": [_clean_text(a, 120) for a in artists[:12] if isinstance(a, str) and _clean_text(a, 120)]
        if isinstance(artists, list)
        else [],
        "album": (_clean_text(raw.get("album"), 200) or None) if isinstance(raw.get("album"), str) else None,
        "year": safe_year,
        "genres": [_clean_text(g, 40) for g in genres[:8] if isinstance(g, str) and _clean_text(g, 40)]
        if isinstance(genres, list)
        else [],
        "language": (_clean_text(raw.get("language"), 40) or None) if isinstance(raw.get("language"), str) else None,
        "mood": (_clean_text(raw.get("mood"), 40) or None) if isinstance(raw.get("mood"), str) else None,
        "tags": [_clean_text(t, MAX_TAG_LEN) for t in tags[:MAX_TAGS] if isinstance(t, str) and _clean_text(t, MAX_TAG_LEN)]
        if isinstance(tags, list)
        else [],
        "isMashup": raw.get("isMashup") is True,
        "isRemix": raw.get("isRemix") is True,
        "remixer": (_clean_text(raw.get("remixer"), 120) or None) if isinstance(raw.get("remixer"), str) else None,
    }


def _api_key() -> str:
    return os.environ.get("GEMINI_LLM_API_KEY", "").strip() or os.environ.get("GEMINI_API_KEY", "").strip()


def _cache_key(api_key: str) -> str:
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()[:16]


def _rank_model(name: str) -> tuple[int, int, str]:
    short = name.removeprefix("models/")
    lower = short.lower()
    for i, pref in enumerate(PREFERRED_MODELS):
        if lower == pref:
            return (0, i, lower)
    # Prefer stable flash models, then any flash, then everything else.
    penalty = 0
    if "preview" in lower or "exp" in lower:
        penalty += 10
    if "flash" in lower:
        return (1, penalty, lower)
    return (2, penalty, lower)


def _discover_models(api_key: str) -> tuple[list[str], int, str | None]:
    """Return (candidate model names, http-ish status, error message)."""
    cache_key = _cache_key(api_key)
    now = time.time()
    with _MODEL_LOCK:
        cached = _MODEL_CACHE.get(cache_key)
        if cached and cached[0] > now and cached[1]:
            return list(cached[1]), 0, None

    req = urllib.request.Request(
        f"{API_BASE}/models?pageSize=1000",
        headers={"x-goog-api-key": api_key},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 429:
            return [], 429, "AI metadata is rate-limited. Try again in a moment."
        if e.code in (401, 403):
            return [], 502, "AI metadata service credentials were rejected by the provider."
        return [], 502, "AI metadata service is unavailable."
    except Exception:
        return [], 504, "AI metadata request timed out or failed."

    models = payload.get("models") if isinstance(payload, dict) else None
    names: list[str] = []
    if isinstance(models, list):
        for item in models:
            if not isinstance(item, dict):
                continue
            name = item.get("name")
            methods = item.get("supportedGenerationMethods")
            if not isinstance(name, str) or not name:
                continue
            if isinstance(methods, list) and "generateContent" not in methods:
                continue
            short = name.removeprefix("models/")
            lower = short.lower()
            if any(skip in lower for skip in ("embed", "aqa", "imagen", "veo", "lyria", "tts", "audio", "image", "vision", "robotics", "computer-use", "gemma")):
                continue
            names.append(short)
    names = sorted(set(names), key=_rank_model)
    if not names:
        return [], 502, "AI metadata service has no usable model configured."
    with _MODEL_LOCK:
        _MODEL_CACHE[cache_key] = (now + MODEL_CACHE_TTL_SEC, names)
    return names[:6], 0, None


def _candidate_models(api_key: str) -> tuple[list[str], int, str | None]:
    pinned = os.environ.get("GEMINI_MODEL", "").strip().removeprefix("models/")
    if pinned:
        return [pinned], 0, None
    return _discover_models(api_key)


def _parse_provider_response(payload: object) -> tuple[dict | None, str | None]:
    if not isinstance(payload, dict):
        return None, "AI metadata response was incomplete."
    candidates = payload.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        return None, "AI metadata response was empty."
    first = candidates[0]
    content = first.get("content") if isinstance(first, dict) else None
    parts = content.get("parts") if isinstance(content, dict) else None
    if not isinstance(parts, list) or not parts:
        return None, "AI metadata response was empty."
    texts = [p.get("text") for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str)]
    text = "".join(texts).strip()
    if not text:
        return None, "AI metadata response was empty."
    parsed = _extract_json(text)
    if not parsed:
        return None, "AI metadata response was not usable."
    return _normalize_meta(parsed), None


def _call_gemini(title: str, uploader: str, description: str, tags: list[str]) -> tuple[int, dict]:
    api_key = _api_key()
    if not api_key:
        return 503, {"error": "AI metadata service is not configured on the server."}

    user_msg = "\n".join(
        part
        for part in [
            f"Title: {title}",
            f"Channel/Artist: {uploader}" if uploader else None,
            f"Description: {description}" if description else None,
            f"Tags: {', '.join(tags)}" if tags else None,
        ]
        if part
    )
    body = {
        "contents": [{"parts": [{"text": f"{SYSTEM_PROMPT}\n\n{user_msg}"}]}],
        "generationConfig": {
            "temperature": 0.1,
            "maxOutputTokens": 768,
            "responseMimeType": "application/json",
        },
    }
    data = json.dumps(body).encode("utf-8")

    models, status, err = _candidate_models(api_key)
    if err or not models:
        return status or 502, {"error": err or "AI metadata service is unavailable."}

    last_status = 502
    last_error = "AI metadata request failed."
    saw_overloaded = False
    saw_timeout = False
    deadline = time.time() + GENERATE_BUDGET_SEC
    for model in _order_models(models)[:4]:
        remaining = deadline - time.time()
        if remaining < 1:
            saw_timeout = True
            last_status = 504
            last_error = "AI metadata request timed out or failed."
            break
        req = urllib.request.Request(
            f"{API_BASE}/models/{model}:generateContent",
            data=data,
            headers={"Content-Type": "application/json", "x-goog-api-key": api_key},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=min(GENERATE_TIMEOUT_SEC, remaining)) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            # Never leak provider bodies or the key. Retry another discovered
            # model only when the model itself is unavailable/unsupported or
            # the provider is temporarily overloaded.
            try:
                detail = e.read().decode("utf-8", errors="ignore").lower()
            except Exception:
                detail = ""
            if e.code == 429:
                return 429, {"error": "AI metadata is rate-limited. Try again in a moment."}
            if e.code in (401, 403):
                return 502, {"error": "AI metadata service credentials were rejected by the provider."}
            if e.code == 404 or (e.code == 400 and ("model" in detail or "not found" in detail)):
                _MODEL_HEALTH[model] = time.time() + _MODEL_HEALTH_TTL_SEC
                last_status = 502
                last_error = "AI metadata service model is unavailable."
                continue
            if e.code in (500, 502, 503, 504):
                _MODEL_HEALTH[model] = time.time() + _MODEL_HEALTH_TTL_SEC
                if e.code == 503:
                    saw_overloaded = True
                    last_status = 503
                    last_error = "AI metadata service is temporarily unavailable. Try again in a moment."
                elif not saw_overloaded:
                    last_status = 502
                    last_error = "AI metadata request failed."
                continue
            return 502, {"error": "AI metadata request failed."}
        except Exception:
            _MODEL_HEALTH[model] = time.time() + _MODEL_HEALTH_TTL_SEC
            saw_timeout = True
            last_status = 504
            last_error = "AI metadata request timed out or failed."
            continue

        meta, parse_error = _parse_provider_response(payload)
        if meta is None:
            return 502, {"error": parse_error or "AI metadata response was not usable."}
        _MODEL_HEALTH.pop(model, None)
        return 200, {"meta": meta}

    if saw_overloaded and not saw_timeout:
        return 503, {"error": "AI metadata service is temporarily unavailable. Try again in a moment."}
    return last_status, {"error": last_error}


def app(environ, start_response):
    cors = cors_headers(
        environ,
        methods="POST, OPTIONS",
        headers="Content-Type, X-Auth-Token",
    )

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

    if not rate_limit(environ, bucket="gemini", limit=20, window_sec=60):
        status, headers, body = json_response(429, {"error": "Too many requests. Please wait a moment."}, cors=cors)
        start_response(status, headers)
        return [body]

    payload = read_json_body(environ, max_bytes=8 * 1024)
    if payload is None:
        status, headers, body = json_response(400, {"error": "invalid request body"}, cors=cors)
        start_response(status, headers)
        return [body]

    title = _clean_text(payload.get("title"), MAX_TITLE)
    if not title:
        status, headers, body = json_response(400, {"error": "missing title"}, cors=cors)
        start_response(status, headers)
        return [body]
    uploader = _clean_text(payload.get("uploader"), MAX_UPLOADER)
    description = _clean_text(payload.get("description"), MAX_DESC)
    tags = _clean_tags(payload.get("tags"))

    status_code, obj = _call_gemini(title, uploader, description, tags)
    status, headers, body = json_response(status_code, obj, cors=cors)
    start_response(status, headers)
    return [body]
