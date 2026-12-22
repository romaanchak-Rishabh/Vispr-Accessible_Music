"""POST /api/gemini - server-side Gemini metadata extraction.

The Gemini API key is read from server environment only (never exposed to browser).
This endpoint is intentionally narrow: it only returns bounded song metadata JSON.
"""

from __future__ import annotations

import json
import os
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

MODEL = os.environ.get("GEMINI_MODEL", "gemini-2.0-flash-lite").strip() or "gemini-2.0-flash-lite"
ENDPOINT = f"https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent"
TIMEOUT_SEC = 12
MAX_TITLE = 300
MAX_UPLOADER = 200
MAX_DESC = 1500
MAX_TAGS = 20
MAX_TAG_LEN = 60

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
    # Gemini may wrap JSON in fences; extract the first object.
    start = text.find("{")
    if start < 0:
        return None
    depth = 0
    for i in range(start, len(text)):
        ch = text[i]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                chunk = text[start : i + 1]
                try:
                    obj = json.loads(chunk)
                except Exception:
                    return None
                return obj if isinstance(obj, dict) else None
    return None


def _normalize_meta(raw: dict) -> dict:
    artists = raw.get("artists")
    genres = raw.get("genres")
    tags = raw.get("tags")
    year = raw.get("year")
    safe_year = year if isinstance(year, int) and 1800 <= year <= 2100 else None
    return {
        "title": _clean_text(raw.get("title"), MAX_TITLE),
        "artists": [_clean_text(a, 120) for a in artists[:12] if isinstance(a, str) and _clean_text(a, 120)] if isinstance(artists, list) else [],
        "album": _clean_text(raw.get("album"), 200) or None if isinstance(raw.get("album"), str) else None,
        "year": safe_year,
        "genres": [_clean_text(g, 40) for g in genres[:8] if isinstance(g, str) and _clean_text(g, 40)] if isinstance(genres, list) else [],
        "language": _clean_text(raw.get("language"), 40) or None if isinstance(raw.get("language"), str) else None,
        "mood": _clean_text(raw.get("mood"), 40) or None if isinstance(raw.get("mood"), str) else None,
        "tags": [_clean_text(t, MAX_TAG_LEN) for t in tags[:MAX_TAGS] if isinstance(t, str) and _clean_text(t, MAX_TAG_LEN)] if isinstance(tags, list) else [],
        "isMashup": raw.get("isMashup") is True,
        "isRemix": raw.get("isRemix") is True,
        "remixer": _clean_text(raw.get("remixer"), 120) or None if isinstance(raw.get("remixer"), str) else None,
    }


def _call_gemini(title: str, uploader: str, description: str, tags: list[str]) -> tuple[int, dict]:
    api_key = os.environ.get("GEMINI_LLM_API_KEY", "").strip() or os.environ.get("GEMINI_API_KEY", "").strip()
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
            "maxOutputTokens": 512,
            "responseMimeType": "application/json",
        },
    }
    req = urllib.request.Request(
        f"{ENDPOINT}?key={api_key}",
        data=json.dumps(body).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        # Do not leak provider response bodies (may contain details).
        if e.code == 429:
            return 429, {"error": "AI metadata is rate-limited. Try again in a moment."}
        if e.code in (401, 403):
            return 502, {"error": "AI metadata service is unavailable."}
        return 502, {"error": "AI metadata request failed."}
    except Exception:
        return 504, {"error": "AI metadata request timed out or failed."}

    try:
        text = payload["candidates"][0]["content"]["parts"][0]["text"]
    except Exception:
        return 502, {"error": "AI metadata response was incomplete."}
    if not isinstance(text, str) or not text.strip():
        return 502, {"error": "AI metadata response was empty."}

    parsed = _extract_json(text)
    if not parsed:
        return 502, {"error": "AI metadata response was not usable."}
    return 200, {"meta": _normalize_meta(parsed)}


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
