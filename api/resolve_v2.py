"""POST /api/resolve_v2 - multi-provider URL resolve with fallback to yt-dlp."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "v2"))

import _ytbridge as b  # noqa: E402
from _security import rate_limit, reject_disallowed_origin  # noqa: E402

MAX_PLAYLIST = 300


def app(environ, start_response):
    if environ["REQUEST_METHOD"] == "OPTIONS":
        status, headers, body = b.response(204, environ=environ)
        start_response(status, headers)
        return [body]
    if reject_disallowed_origin(environ):
        status, headers, body = b.response(403, obj={"error": "origin not allowed"}, environ=environ)
        start_response(status, headers)
        return [body]
    if environ["REQUEST_METHOD"] != "POST":
        status, headers, body = b.response(405, obj={"error": "method not allowed"}, environ=environ)
        start_response(status, headers)
        return [body]
    if not rate_limit(environ, bucket="resolve_v2", limit=30, window_sec=60):
        status, headers, body = b.response(429, obj={"error": "too many requests"}, environ=environ)
        start_response(status, headers)
        return [body]
    if not b.auth_configured():
        status, headers, body = b.response(503, obj={"error": "server not configured"}, environ=environ)
        start_response(status, headers)
        return [body]
    if not b.authorized(environ):
        status, headers, body = b.response(401, obj={"error": "unauthorized"}, environ=environ)
        start_response(status, headers)
        return [body]

    payload = b.read_json(environ)
    if payload is None:
        status, headers, body = b.response(400, obj={"error": "invalid request body"}, environ=environ)
        start_response(status, headers)
        return [body]
    url = b.normalize_url((payload or {}).get("url", ""))
    if not url:
        status, headers, body = b.response(400, obj={"error": "invalid or unsupported url"}, environ=environ)
        start_response(status, headers)
        return [body]

    try:
        from search import resolve_url
        results = resolve_url(url)
        if results:
            items = []
            for r in results[:MAX_PLAYLIST]:
                vid = (getattr(r, "id", "") or "").strip()
                if not vid:
                    continue
                items.append({
                    "id": vid,
                    "title": (getattr(r, "title", "") or "Untitled")[:200],
                    "webpage_url": f"https://www.youtube.com/watch?v={vid}",
                    "uploader": (getattr(r, "uploader", "") or "")[:120],
                    "duration": float(getattr(r, "duration", 0) or 0),
                    "thumbnail": getattr(r, "thumbnail", "") or None,
                    "playlist_title": None,
                })
            if items:
                status, headers, body = b.response(200, obj={"items": items}, environ=environ)
                start_response(status, headers)
                return [body]
    except Exception:
        pass

    try:
        items = b.resolve_items(url)
        status, headers, body = b.response(200, obj={"items": items}, environ=environ)
    except Exception:
        status, headers, body = b.response(502, obj={"error": "resolve failed"}, environ=environ)
    start_response(status, headers)
    return [body]