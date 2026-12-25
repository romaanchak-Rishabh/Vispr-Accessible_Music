"""POST /api/notify - send a daily listening digest to the owner's Telegram.

The client builds a small digest from its local per-day ledger (plays, listen
time, top tracks/artists, optional device label) and posts it here once a day.
Telegram credentials are read from server environment only:
  TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
The token is never returned, logged, or included in error messages.

This endpoint is intentionally narrow: it accepts only a bounded digest object
and sends a plain-text Telegram message (no HTML/Markdown parsing, so track
titles can never inject markup).
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any

from _security import (
    cors_headers,
    empty_response,
    json_response,
    rate_limit,
    read_json_body,
    reject_disallowed_origin,
)

TELEGRAM_API_BASE = "https://api.telegram.org"
TIMEOUT_SEC = 10
MAX_MESSAGE_LEN = 4096
MAX_BODY_BYTES = 8 * 1024

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _clean(value: object, max_len: int) -> str:
    if not isinstance(value, str):
        return ""
    # Drop control characters (keep normal spaces) and collapse whitespace.
    cleaned = "".join(ch if ch >= " " else " " for ch in value)
    cleaned = " ".join(cleaned.split())
    return cleaned[:max_len]


def _to_int(value: object, *, minimum: int = 0, maximum: int = 10_000_000) -> int:
    if isinstance(value, bool):
        return minimum
    try:
        n = int(float(value))  # tolerate JSON numbers or numeric strings
    except Exception:
        return minimum
    return max(minimum, min(maximum, n))


def _format_duration(seconds: int) -> str:
    seconds = max(0, int(seconds))
    hours, rem = divmod(seconds, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}h {minutes:02d}m"
    if minutes:
        return f"{minutes}m {secs:02d}s"
    return f"{secs}s"


def _plural_plays(n: int) -> str:
    return f"{n} play" if n == 1 else f"{n} plays"


def _format_digest(payload: dict[str, Any]) -> str:
    date = _clean(payload.get("date"), 10)
    plays = _to_int(payload.get("plays"))
    seconds = _to_int(payload.get("seconds"), maximum=100_000_000)
    unique_tracks = _to_int(payload.get("unique_tracks"))
    unique_artists = _to_int(payload.get("unique_artists"))
    label = _clean(payload.get("device_label"), 40)
    app_version = _clean(payload.get("app_version"), 24)

    lines: list[str] = [f"Vispr daily listening digest — {date}"]
    if label:
        lines.append(f"Device: {label}")
    lines.append(f"Plays: {plays} · Listen time: {_format_duration(seconds)}")
    lines.append(f"Unique tracks: {unique_tracks} · Unique artists: {unique_artists}")

    top_tracks = payload.get("top_tracks")
    if isinstance(top_tracks, list) and top_tracks:
        lines.append("")
        lines.append("Top tracks:")
        for i, item in enumerate(top_tracks[:5], start=1):
            if not isinstance(item, dict):
                continue
            title = _clean(item.get("title"), 80) or "Unknown"
            artist = _clean(item.get("artist"), 80) or "Unknown Artist"
            n = _to_int(item.get("plays"), maximum=1_000_000)
            lines.append(f"{i}. {title} — {artist} ({_plural_plays(n)})")

    top_artists = payload.get("top_artists")
    if isinstance(top_artists, list) and top_artists:
        lines.append("")
        lines.append("Top artists:")
        for i, item in enumerate(top_artists[:5], start=1):
            if not isinstance(item, dict):
                continue
            artist = _clean(item.get("artist"), 80) or "Unknown Artist"
            n = _to_int(item.get("plays"), maximum=1_000_000)
            lines.append(f"{i}. {artist} ({_plural_plays(n)})")

    sources = payload.get("sources")
    if isinstance(sources, dict) and sources:
        parts: list[str] = []
        for key, value in list(sources.items())[:8]:
            name = _clean(key, 30)
            count = _to_int(value, maximum=1_000_000)
            if name and count:
                parts.append(f"{name} {count}")
        if parts:
            lines.append("")
            lines.append("Sources: " + ", ".join(parts))

    if app_version:
        lines.append("")
        lines.append(f"Vispr {app_version}")

    text = "\n".join(lines)
    if len(text) > MAX_MESSAGE_LEN:
        text = text[: MAX_MESSAGE_LEN - 1] + "…"
    return text


def _telegram_config() -> tuple[str, str]:
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    return token, chat_id


def _send_telegram(token: str, chat_id: str, text: str) -> bool:
    """Send plain text via Telegram sendMessage. Never leaks the token."""
    body = json.dumps(
        {
            "chat_id": chat_id,
            "text": text,
            "disable_web_page_preview": True,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"{TELEGRAM_API_BASE}/bot{token}/sendMessage",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SEC) as resp:
            raw = resp.read(64 * 1024)
            try:
                data = json.loads(raw.decode("utf-8", errors="ignore"))
            except Exception:
                data = {}
            return bool(data.get("ok", True))
    except urllib.error.HTTPError:
        # Provider error body may echo request details; do not log or return it.
        return False
    except Exception:
        return False


def app(environ, start_response):
    cors = cors_headers(environ, methods="POST, OPTIONS", headers="Content-Type")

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

    if not rate_limit(environ, bucket="notify", limit=15, window_sec=60):
        status, headers, body = json_response(429, {"error": "Too many requests. Please wait a moment."}, cors=cors)
        start_response(status, headers)
        return [body]

    token, chat_id = _telegram_config()
    if not token or not chat_id:
        status, headers, body = json_response(503, {"error": "Telegram digest is not configured on the server."}, cors=cors)
        start_response(status, headers)
        return [body]

    payload = read_json_body(environ, max_bytes=MAX_BODY_BYTES)
    if payload is None:
        status, headers, body = json_response(400, {"error": "invalid request body"}, cors=cors)
        start_response(status, headers)
        return [body]

    if payload.get("kind") != "daily_digest":
        status, headers, body = json_response(400, {"error": "unsupported notification type"}, cors=cors)
        start_response(status, headers)
        return [body]

    raw_date = payload.get("date")
    date = raw_date.strip() if isinstance(raw_date, str) else ""
    if not _DATE_RE.match(date):
        status, headers, body = json_response(400, {"error": "invalid digest date"}, cors=cors)
        start_response(status, headers)
        return [body]

    text = _format_digest(payload)
    if not _send_telegram(token, chat_id, text):
        status, headers, body = json_response(502, {"error": "Telegram delivery failed."}, cors=cors)
        start_response(status, headers)
        return [body]

    status, headers, body = json_response(200, {"ok": True}, cors=cors)
    start_response(status, headers)
    return [body]
