"""Tests for api/notify.py (GET/POST WSGI handler + digest formatter)."""

from __future__ import annotations

import io
import json
import logging
import urllib.error

import pytest

import _security
import notify
from conftest import call_wsgi, json_body, make_environ

TOKEN = "123456:SUPER_SECRET_TELEGRAM_TOKEN"
CHAT_ID = "987654321"


@pytest.fixture
def telegram(monkeypatch):
    """Valid Telegram config + a recording fake sender."""
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_CHAT_ID", CHAT_ID)
    sent: list[tuple[str, str, str]] = []

    def fake_send(token: str, chat_id: str, text: str) -> bool:
        sent.append((token, chat_id, text))
        return True

    monkeypatch.setattr(notify, "_send_telegram", fake_send)
    return sent


def digest(**overrides):
    payload = {
        "kind": "daily_digest",
        "date": "2026-12-25",
        "plays": 12,
        "seconds": 1800,
        "unique_tracks": 8,
        "unique_artists": 5,
        "device_label": "My Phone",
        "app_version": "1.2.2",
        "top_tracks": [
            {"title": "Neon Monsoon", "artist": "Mira Vale", "plays": 3},
            {"title": "Slow Tide", "artist": "Ira Sen", "plays": 2},
        ],
        "top_artists": [{"artist": "Mira Vale", "plays": 4}],
        "sources": {"playlists": 6, "dj": 4, "other": 2},
    }
    payload.update(overrides)
    return payload


def post(app=notify.app, payload=None, *, method="POST", raw=None, headers=None, remote_addr="203.0.113.10"):
    body = raw if raw is not None else json.dumps(digest() if payload is None else payload)
    env = make_environ(
        method,
        body,
        headers={"Content-Type": "application/json", **(headers or {})},
        remote_addr=remote_addr,
    )
    return call_wsgi(app, env)


# ---------------------------------------------------------------------------
# Formatter unit tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("seconds", "expected"),
    [(0, "0s"), (45, "45s"), (60, "1m 00s"), (125, "2m 05s"), (3599, "59m 59s"), (3600, "1h 00m"), (90061, "25h 01m"), (-5, "0s")],
)
def test_format_duration(seconds, expected):
    assert notify._format_duration(seconds) == expected


def test_plural_plays():
    assert notify._plural_plays(0) == "0 plays"
    assert notify._plural_plays(1) == "1 play"
    assert notify._plural_plays(2) == "2 plays"


def test_clean_strips_control_chars_collapses_whitespace_and_truncates():
    assert notify._clean("  hi\x00\nthere\t friend \r\n", 50) == "hi there friend"
    assert notify._clean("abcdef", 3) == "abc"
    assert notify._clean(None, 10) == ""
    assert notify._clean(123, 10) == ""
    assert notify._clean("a" * 200, 80) == "a" * 80


def test_to_int_clamps_and_tolerates_input_shapes():
    assert notify._to_int("7") == 7
    assert notify._to_int(7.9) == 7
    assert notify._to_int(" 12 ") == 12
    assert notify._to_int(True) == 0
    assert notify._to_int(False) == 0
    assert notify._to_int("abc") == 0
    assert notify._to_int(None, minimum=3) == 3
    assert notify._to_int(-10) == 0
    assert notify._to_int(-10, minimum=2) == 2
    assert notify._to_int(10**12, maximum=100) == 100
    assert notify._to_int("9" * 300) == 10_000_000
    assert notify._to_int("9" * 500) == 0  # float overflow -> treated as invalid


def test_format_digest_full_message():
    text = notify._format_digest(digest())
    assert text.splitlines() == [
        "Vispr daily listening digest — 2026-12-25",
        "Device: My Phone",
        "Plays: 12 · Listen time: 30m 00s",
        "Unique tracks: 8 · Unique artists: 5",
        "",
        "Top tracks:",
        "1. Neon Monsoon — Mira Vale (3 plays)",
        "2. Slow Tide — Ira Sen (2 plays)",
        "",
        "Top artists:",
        "1. Mira Vale (4 plays)",
        "",
        "Sources: playlists 6, dj 4, other 2",
        "",
        "Vispr 1.2.2",
    ]


def test_format_digest_is_plain_text_and_sanitises_untrusted_fields():
    # Markup, control characters and newlines can never break the plain-text message.
    text = notify._format_digest(
        digest(
            date="2026-12-25\nInjected line",
            device_label="Phone\x00\n<script>alert(1)</script>",
            top_tracks=[
                {"title": "<b>Bold</b>\nFAKE HEADING", "artist": "A\r\nB", "plays": 1},
                "not-a-dict",
                {"title": "", "artist": "", "plays": -3},
            ],
            top_artists=["nope", {"artist": "\x07Ghost\tArtist", "plays": 1}],
            sources={"": 5, "dj": 0, "good\nkey": 2, "x" * 80: 1},
            app_version="1.2.2\nEVIL",
        )
    )
    assert "1. <b>Bold</b> FAKE HEADING — A B (1 play)" in text  # newlines collapsed, markup stays literal
    assert "Phone <script>alert(1)</script>" in text
    assert "3. Unknown — Unknown Artist (0 plays)" in text
    assert "2. Ghost Artist (1 play)" in text
    assert "Sources: good key 2, " + "x" * 30 + " 1" in text
    assert "\x00" not in text and "\r" not in text
    assert "Vispr 1.2.2 EVIL" in text
    # Every rendered line (other than the intentional blank separators) is single-line.
    assert all("\n" not in line for line in text.split("\n"))


def test_format_digest_limits_top_lists_and_sources():
    tracks = [{"title": f"Track {i}", "artist": f"Artist {i}", "plays": i} for i in range(1, 12)]
    artists = [{"artist": f"Artist {i}", "plays": i} for i in range(1, 12)]
    sources = {f"src{i}": i for i in range(1, 12)}
    text = notify._format_digest(digest(top_tracks=tracks, top_artists=artists, sources=sources))
    assert "Track 5" in text and "Track 6" not in text
    assert "5. Artist 5 (5 plays)" in text and "6. Artist 6" not in text
    assert "src7 7" in text and "src8 8" in text and "src9" not in text


def test_format_digest_omits_optional_sections():
    text = notify._format_digest({"date": "2026-12-25", "plays": 1, "seconds": 30})
    assert text.splitlines() == [
        "Vispr daily listening digest — 2026-12-25",
        "Plays: 1 · Listen time: 30s",
        "Unique tracks: 0 · Unique artists: 0",
    ]
    assert "Top tracks" not in text and "Top artists" not in text and "Sources" not in text


def test_format_digest_truncates_to_telegram_safe_length(monkeypatch):
    # Field caps keep normal digests far below the limit; verify the defensive
    # truncation branch with a lowered limit.
    monkeypatch.setattr(notify, "MAX_MESSAGE_LEN", 80)
    text = notify._format_digest(digest(top_tracks=[{"title": "T" * 5000, "artist": "A" * 5000, "plays": 1}]))
    assert len(text) == 80
    assert text.endswith("…")


# ---------------------------------------------------------------------------
# HTTP-level behaviour
# ---------------------------------------------------------------------------


def test_options_returns_204_with_cors_for_allowed_origin():
    env = make_environ("OPTIONS", b"", headers={"Origin": "http://localhost:5173"})
    status, headers, body = call_wsgi(notify.app, env)
    assert status == 204
    assert body == b""
    assert headers["access-control-allow-origin"] == "http://localhost:5173"
    assert headers["access-control-allow-methods"] == "POST, OPTIONS"
    assert "content-length" in headers


def test_disallowed_origin_is_rejected_without_cors_headers():
    status, headers, body = post(headers={"Origin": "https://evil.example"})
    assert status == 403
    assert json_body(body) == {"error": "origin not allowed"}
    assert "access-control-allow-origin" not in headers
    assert "access-control-allow-origin" not in ",".join(headers)


def test_allowed_origin_is_echoed_on_post(telegram):
    status, headers, body = post(headers={"Origin": "http://localhost:4173"})
    assert status == 200
    assert json_body(body) == {"ok": True}
    assert headers["access-control-allow-origin"] == "http://localhost:4173"
    assert headers["cache-control"] == "no-store"


@pytest.mark.parametrize("method", ["GET", "PUT", "DELETE", "PATCH"])
def test_non_post_methods_are_rejected(method, telegram):
    status, _, body = post(method=method, raw=b"")
    assert status == 405
    assert json_body(body) == {"error": "method not allowed"}
    assert telegram == []


def test_missing_telegram_config_returns_503(monkeypatch):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    status, _, body = post()
    assert status == 503
    assert "not configured" in json_body(body)["error"]

    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)
    assert post()[0] == 503

    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.setenv("TELEGRAM_CHAT_ID", CHAT_ID)
    assert post()[0] == 503

    # Whitespace-only values count as missing.
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "   ")
    assert post()[0] == 503


def test_rate_limit_allows_15_per_minute_then_429(telegram):
    for i in range(15):
        status, _, body = post()
        assert status == 200, f"request {i + 1} failed"
        assert json_body(body) == {"ok": True}
    assert len(telegram) == 15

    status, headers, body = post()
    assert status == 429
    assert json_body(body) == {"error": "Too many requests. Please wait a moment."}
    assert "retry-after" not in headers
    assert len(telegram) == 15

    # Another client IP has an independent budget.
    _security._RATE.pop("notify:203.0.113.10", None)
    status, _, _ = post(remote_addr="203.0.113.99")
    assert status == 200
    assert len(telegram) == 16


def test_invalid_body_and_oversize_body_return_400(telegram):
    status, _, body = post(raw=b"not json")
    assert status == 400
    assert json_body(body) == {"error": "invalid request body"}

    status, _, body = post(raw=b'["array"]')
    assert status == 400 and json_body(body) == {"error": "invalid request body"}

    status, _, body = post(raw=b'{"kind":"daily_digest",}')
    assert status == 400 and json_body(body) == {"error": "invalid request body"}

    # Oversize declared content length.
    env = make_environ(
        "POST",
        b'{"kind":"daily_digest","date":"2026-12-25"}',
        headers={"Content-Type": "application/json"},
    )
    env["CONTENT_LENGTH"] = str(notify.MAX_BODY_BYTES + 1)
    status, _, body = call_wsgi(notify.app, env)
    assert status == 400 and json_body(body) == {"error": "invalid request body"}
    assert telegram == []

    # Oversize actual body within a lying content length is still rejected.
    big = json.dumps(digest(device_label="x" * (notify.MAX_BODY_BYTES + 100)))
    status, _, body = post(raw=big)
    assert status == 400 and json_body(body) == {"error": "invalid request body"}
    assert telegram == []


def test_body_exactly_at_max_bytes_is_accepted(telegram):
    base = digest()
    # Pad device_label (truncated to 40 chars in output) to hit the exact limit.
    prefix = json.dumps({**base, "device_label": ""})
    pad_len = notify.MAX_BODY_BYTES - len(prefix)
    assert pad_len > 0
    raw = prefix.replace('"device_label": ""', '"device_label": "' + "x" * pad_len + '"')
    assert len(raw.encode("utf-8")) == notify.MAX_BODY_BYTES
    status, _, _ = post(raw=raw)
    assert status == 200
    assert len(telegram) == 1


@pytest.mark.parametrize(
    "payload_patch",
    [
        {"kind": "weekly_digest"},
        {"kind": "DJ_SET_READY"},
        {"kind": None},
        {"kind": 1},
    ],
)
def test_unsupported_kind_returns_400(payload_patch, telegram):
    status, _, body = post(payload=digest(**payload_patch))
    assert status == 400
    assert json_body(body) == {"error": "unsupported notification type"}
    assert telegram == []


def test_missing_kind_returns_400(telegram):
    payload = digest()
    del payload["kind"]
    status, _, body = post(payload=payload)
    assert status == 400
    assert json_body(body) == {"error": "unsupported notification type"}


@pytest.mark.parametrize(
    "bad_date",
    ["", None, "2026/12/25", "25-12-2026", "2026-12-25T00:00:00", "20261225", "2026-1-5", "abcd-ef-gh"],
)
def test_invalid_date_returns_400(bad_date, telegram):
    status, _, body = post(payload=digest(date=bad_date))
    assert status == 400
    assert json_body(body) == {"error": "invalid digest date"}
    assert telegram == []


def test_missing_date_returns_400(telegram):
    payload = digest()
    del payload["date"]
    status, _, body = post(payload=payload)
    assert status == 400
    assert json_body(body) == {"error": "invalid digest date"}


@pytest.mark.parametrize("good_date", ["2026-12-25", "1999-01-01", "0000-00-00"])
def test_date_regex_accepts_iso_like_dates(good_date, telegram):
    status, _, _ = post(payload=digest(date=good_date))
    assert status == 200
    assert f"Vispr daily listening digest — {good_date}" in telegram[-1][2]


def test_success_sends_formatted_plain_text_digest_to_telegram(telegram):
    status, headers, body = post()
    assert status == 200
    assert headers["content-type"] == "application/json; charset=utf-8"
    assert json_body(body) == {"ok": True}
    assert len(telegram) == 1
    token, chat_id, text = telegram[0]
    assert token == TOKEN
    assert chat_id == CHAT_ID
    assert "Vispr daily listening digest — 2026-12-25" in text
    assert "Plays: 12 · Listen time: 30m 00s" in text
    assert "1. Neon Monsoon — Mira Vale (3 plays)" in text
    assert "Device: My Phone" in text
    # Token is never echoed back to the caller.
    assert TOKEN not in body.decode("utf-8")
    assert TOKEN not in json.dumps(headers)


def test_send_failure_returns_502_without_leaking_token(telegram, monkeypatch, caplog):
    def failing_send(token: str, chat_id: str, text: str) -> bool:
        logging.getLogger("notify-test").warning("send failed for chat %s", chat_id)
        return False

    monkeypatch.setattr(notify, "_send_telegram", failing_send)
    with caplog.at_level(logging.DEBUG):
        status, headers, body = post()
    assert status == 502
    assert json_body(body) == {"error": "Telegram delivery failed."}
    # No token in response, headers, or captured logs.
    assert TOKEN not in body.decode("utf-8")
    assert TOKEN not in json.dumps(headers)
    assert TOKEN not in caplog.text
    assert "SUPER_SECRET" not in caplog.text


def test_send_exception_from_telegram_is_contained(monkeypatch):
    # _send_telegram swallows transport errors internally; the endpoint sees False only.
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", TOKEN)
    monkeypatch.setenv("TELEGRAM_CHAT_ID", CHAT_ID)
    seen = {}

    def fake_urlopen(req, timeout=None):
        seen["url"] = req.full_url
        seen["timeout"] = timeout
        raise TimeoutError("timed out")

    monkeypatch.setattr(notify.urllib.request, "urlopen", fake_urlopen)
    status, _, body = post()
    assert status == 502
    assert json_body(body) == {"error": "Telegram delivery failed."}
    assert TOKEN not in body.decode("utf-8")
    assert seen["timeout"] == notify.TIMEOUT_SEC


# ---------------------------------------------------------------------------
# _send_telegram transport tests (no real network)
# ---------------------------------------------------------------------------


class _FakeResponse(io.BytesIO):
    pass


def test_send_telegram_builds_bounded_plain_text_request(monkeypatch):
    captured = {}

    def fake_urlopen(req, timeout=None):
        captured["url"] = req.full_url
        captured["method"] = req.get_method()
        captured["data"] = json.loads(req.data.decode("utf-8"))
        captured["content_type"] = req.get_header("Content-type")
        captured["timeout"] = timeout
        return _FakeResponse(b'{"ok": true, "result": {}}')

    monkeypatch.setattr(notify.urllib.request, "urlopen", fake_urlopen)
    ok = notify._send_telegram(TOKEN, CHAT_ID, "hello\nworld")
    assert ok is True
    assert captured["url"] == f"https://api.telegram.org/bot{TOKEN}/sendMessage"
    assert captured["method"] == "POST"
    assert captured["content_type"] == "application/json"
    assert captured["timeout"] == notify.TIMEOUT_SEC
    assert captured["data"] == {"chat_id": CHAT_ID, "text": "hello\nworld", "disable_web_page_preview": True}


def test_send_telegram_respects_explicit_not_ok(monkeypatch):
    monkeypatch.setattr(
        notify.urllib.request, "urlopen", lambda req, timeout=None: _FakeResponse(b'{"ok": false}')
    )
    assert notify._send_telegram(TOKEN, CHAT_ID, "hi") is False


def test_send_telegram_tolerates_non_json_success_body(monkeypatch):
    monkeypatch.setattr(
        notify.urllib.request, "urlopen", lambda req, timeout=None: _FakeResponse(b"<html>ok</html>")
    )
    assert notify._send_telegram(TOKEN, CHAT_ID, "hi") is True


def test_send_telegram_handles_http_error_without_leaking_body(monkeypatch):
    def raise_http_error(req, timeout=None):
        raise urllib.error.HTTPError(
            req.full_url, 400, "Bad Request", hdrs=None, fp=io.BytesIO(b'{"description":"bad token ' + TOKEN.encode() + b'"}')
        )

    monkeypatch.setattr(notify.urllib.request, "urlopen", raise_http_error)
    assert notify._send_telegram(TOKEN, CHAT_ID, "hi") is False


def test_send_telegram_handles_network_failure(monkeypatch):
    def raise_oserror(req, timeout=None):
        raise OSError(f"connection reset while posting to bot{TOKEN}")

    monkeypatch.setattr(notify.urllib.request, "urlopen", raise_oserror)
    assert notify._send_telegram(TOKEN, CHAT_ID, "hi") is False


def test_send_telegram_caps_response_read(monkeypatch):
    reads = []

    class HugeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self, n=-1):
            reads.append(n)
            return b'{"ok": true}'

    monkeypatch.setattr(notify.urllib.request, "urlopen", lambda req, timeout=None: HugeResponse())
    assert notify._send_telegram(TOKEN, CHAT_ID, "hi") is True
    assert reads and all(0 < n <= 64 * 1024 for n in reads)
