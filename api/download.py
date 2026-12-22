"""POST /api/download - download a single YouTube video's audio and stream it back."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import _ytbridge as b  # noqa: E402
from _security import rate_limit, reject_disallowed_origin  # noqa: E402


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
    if not rate_limit(environ, bucket="download", limit=20, window_sec=60):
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
        data, ext, filename = b.download_audio(url)
    except ValueError:
        status, headers, body = b.response(400, obj={"error": "invalid or unsupported url"}, environ=environ)
        start_response(status, headers)
        return [body]
    except Exception:
        status, headers, body = b.response(502, obj={"error": "download failed"}, environ=environ)
        start_response(status, headers)
        return [body]

    mime = (
        "audio/mp4" if ext in ("m4a", "mp4")
        else "audio/webm" if ext in ("webm", "opus")
        else "audio/mpeg"
    )
    ascii_name = filename.encode("ascii", "ignore").decode() or f"song.{ext}"
    status, headers, body = b.response(
        200,
        body=data,
        extra_headers=[("Content-Disposition", f"attachment; filename*=UTF-8''{ascii_name}")],
        environ=environ,
    )
    headers = [(k, mime if k == "Content-Type" else v) for k, v in headers]
    start_response(status, headers)
    return [body]