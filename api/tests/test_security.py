"""Tests for api/_security.py shared helpers."""

from __future__ import annotations

import json

import pytest

import _security
from conftest import call_wsgi, json_body, make_environ

# ---------------------------------------------------------------------------
# Origins & CORS
# ---------------------------------------------------------------------------


def test_allowed_origins_defaults_and_env(monkeypatch):
    for name in ("ALLOWED_ORIGINS", "VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
        monkeypatch.delenv(name, raising=False)
    defaults = _security.allowed_origins()
    assert {"http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:4173", "http://localhost:8080"} <= defaults
    assert "https://vispr.vercel.app" not in defaults

    monkeypatch.setenv("ALLOWED_ORIGINS", " https://vispr.vercel.app , https://staging.example.com ,, ")
    monkeypatch.setenv("VERCEL_URL", "vispr-git-branch.vercel.app")
    monkeypatch.setenv("VERCEL_BRANCH_URL", "vispr-branch.vercel.app")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "vispr.vercel.app")
    origins = _security.allowed_origins()
    assert {"https://vispr.vercel.app", "https://staging.example.com", "https://vispr-git-branch.vercel.app",
            "https://vispr-branch.vercel.app"} <= origins
    # Defaults are never lost when extra origins are configured.
    assert "http://localhost:5173" in origins


def test_cors_origin_for_only_echoes_allowlisted_origins(monkeypatch):
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    assert _security.cors_origin_for({}) is None
    assert _security.cors_origin_for({"HTTP_ORIGIN": ""}) is None
    assert _security.cors_origin_for({"HTTP_ORIGIN": "http://localhost:5173"}) == "http://localhost:5173"
    assert _security.cors_origin_for({"HTTP_ORIGIN": "http://localhost:5173/"}) is None
    assert _security.cors_origin_for({"HTTP_ORIGIN": "https://evil.example"}) is None
    assert _security.cors_origin_for({"HTTP_ORIGIN": "null"}) is None
    assert _security.cors_origin_for({"HTTP_ORIGIN": "http://localhost:5173.evil.com"}) is None


def test_cors_headers_allowed_unknown_and_credentials(monkeypatch):
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    allowed = dict(_security.cors_headers(
        {"HTTP_ORIGIN": "http://localhost:5173"}, methods="POST, OPTIONS", headers="Content-Type",
    ))
    assert allowed["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert allowed["Vary"] == "Origin"
    assert allowed["Access-Control-Allow-Methods"] == "POST, OPTIONS"
    assert allowed["Access-Control-Allow-Headers"] == "Content-Type"
    assert allowed["Access-Control-Max-Age"] == "600"
    assert "Access-Control-Allow-Credentials" not in allowed

    # Unknown origin never gets ACAO and never a wildcard.
    denied = dict(_security.cors_headers({"HTTP_ORIGIN": "https://evil.example"}, methods="POST", headers="Content-Type"))
    assert "Access-Control-Allow-Origin" not in denied
    assert "Access-Control-Allow-Credentials" not in denied
    assert "*" not in denied.values()

    # No Origin header (same-origin / curl): still no wildcard.
    same_origin = dict(_security.cors_headers({}, methods="POST", headers="Content-Type"))
    assert "Access-Control-Allow-Origin" not in same_origin
    assert same_origin["Access-Control-Allow-Methods"] == "POST"

    creds = dict(_security.cors_headers(
        {"HTTP_ORIGIN": "http://localhost:5173"}, methods="POST", headers="Content-Type", allow_credentials=True,
    ))
    assert creds["Access-Control-Allow-Credentials"] == "true"
    creds_denied = dict(_security.cors_headers(
        {"HTTP_ORIGIN": "https://evil.example"}, methods="POST", headers="Content-Type", allow_credentials=True,
    ))
    assert "Access-Control-Allow-Credentials" not in creds_denied


@pytest.mark.parametrize(
    ("origin", "rejected"),
    [
        (None, False),
        ("", False),
        ("http://localhost:5173", False),
        ("http://127.0.0.1:4173", False),
        ("https://evil.example", True),
        ("http://localhost:5174", True),
        ("https://vispr.vercel.app", True),  # not configured in this test
    ],
)
def test_reject_disallowed_origin(origin, rejected, monkeypatch):
    monkeypatch.delenv("ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("VERCEL_URL", raising=False)
    monkeypatch.delenv("VERCEL_BRANCH_URL", raising=False)
    monkeypatch.delenv("VERCEL_PROJECT_PRODUCTION_URL", raising=False)
    environ = {} if origin is None else {"HTTP_ORIGIN": origin}
    assert _security.reject_disallowed_origin(environ) is rejected


def test_reject_disallowed_origin_accepts_configured_production_url(monkeypatch):
    monkeypatch.setenv("ALLOWED_ORIGINS", "https://vispr.vercel.app")
    assert _security.reject_disallowed_origin({"HTTP_ORIGIN": "https://vispr.vercel.app"}) is False
    assert _security.reject_disallowed_origin({"HTTP_ORIGIN": "https://vispr.vercel.app.evil.com"}) is True


# ---------------------------------------------------------------------------
# Response helpers
# ---------------------------------------------------------------------------


def test_json_response_shape_and_headers():
    status, raw_headers, body = _security.json_response(429, {"error": "Too many requests."})
    headers = dict(raw_headers)
    assert status == "429"
    assert json.loads(body) == {"error": "Too many requests."}
    assert headers["Content-Type"] == "application/json; charset=utf-8"
    assert headers["Content-Length"] == str(len(body))
    assert headers["Cache-Control"] == "no-store"
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert b": " not in body and b", " not in body  # compact separators

    status, raw_headers, body = _security.json_response(
        200, {"ok": True}, cors=[("Access-Control-Allow-Origin", "http://localhost:5173")], extra=[("Retry-After", "60")],
    )
    headers = dict(raw_headers)
    assert status == "200"
    assert headers["Access-Control-Allow-Origin"] == "http://localhost:5173"
    assert headers["Retry-After"] == "60"


def test_json_response_escapes_unicode_as_ascii_json():
    status, raw_headers, body = _security.json_response(200, {"title": "Tum Hi Ho — Café"})
    headers = dict(raw_headers)
    assert status == "200"
    body.decode("ascii")
    assert json.loads(body)["title"] == "Tum Hi Ho — Café"
    assert int(headers["Content-Length"]) == len(body)


def test_empty_response():
    status, raw_headers, body = _security.empty_response(204, cors=[("Access-Control-Allow-Origin", "http://localhost:5173")])
    headers = dict(raw_headers)
    assert status == "204"
    assert body == b""
    assert headers["Content-Length"] == "0"
    assert headers["Cache-Control"] == "no-store"
    assert headers["Access-Control-Allow-Origin"] == "http://localhost:5173"


# ---------------------------------------------------------------------------
# Auth / secrets
# ---------------------------------------------------------------------------


def test_constant_time_eq():
    assert _security.constant_time_eq("secret-token", "secret-token") is True
    assert _security.constant_time_eq("secret-token", "secret-tokeN") is False
    assert _security.constant_time_eq("", "") is True
    assert _security.constant_time_eq("short", "much-longer-value") is False
    assert _security.constant_time_eq("pässword", "pässword") is True


def test_authorized_flow(monkeypatch):
    monkeypatch.delenv("YTDLP_SECRET", raising=False)
    assert _security.authorized({}) is True  # no secret configured => auth disabled
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "anything"}) is True

    monkeypatch.setenv("YTDLP_SECRET", "s3cret-token")
    assert _security.authorized({}) is False
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": ""}) is False
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "wrong"}) is False
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "s3cret-token "}) is True  # trimmed
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "s3cret-token"}) is True

    monkeypatch.setenv("CUSTOM_SECRET", "abc")
    assert _security.authorized({}, secret_env="CUSTOM_SECRET") is False
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "abc"}, secret_env="CUSTOM_SECRET") is True
    assert _security.authorized({"HTTP_X_AUTH_TOKEN": "s3cret-token"}, secret_env="CUSTOM_SECRET") is False


# ---------------------------------------------------------------------------
# Client IP & rate limiting
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("environ", "env", "expected"),
    [
        ({"REMOTE_ADDR": "203.0.113.5"}, {}, "203.0.113.5"),
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4"}, {}, "203.0.113.5"),  # untrusted by default
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4"}, {"TRUSTED_PROXY_HOPS": "1"}, "1.2.3.4"),
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4, 10.0.0.1"}, {"TRUSTED_PROXY_HOPS": "1"}, "10.0.0.1"),
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4, 10.0.0.1"}, {"TRUSTED_PROXY_HOPS": "2"}, "1.2.3.4"),
        # Trusted proxies but no forwarded header -> fall back to REMOTE_ADDR.
        ({"REMOTE_ADDR": "203.0.113.5"}, {"TRUSTED_PROXY_HOPS": "1"}, "203.0.113.5"),
        # Bad config is treated as "trust nobody".
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4"}, {"TRUSTED_PROXY_HOPS": "abc"}, "203.0.113.5"),
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4"}, {"TRUSTED_PROXY_HOPS": "-1"}, "203.0.113.5"),
        ({}, {}, "unknown"),
        ({"REMOTE_ADDR": "  203.0.113.5  "}, {}, "203.0.113.5"),
        ({"REMOTE_ADDR": "a" * 120}, {}, "a" * 80),
        ({"REMOTE_ADDR": "203.0.113.5", "HTTP_X_FORWARDED_FOR": "1.2.3.4"}, {"TRUSTED_PROXY_HOPS": "5"}, "203.0.113.5"),
    ],
)
def test_client_ip(environ, env, expected, monkeypatch):
    monkeypatch.delenv("TRUSTED_PROXY_HOPS", raising=False)
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    assert _security.client_ip(environ) == expected


def test_rate_limit_counts_per_ip_and_bucket(monkeypatch):
    clock = {"now": 1000.0}
    monkeypatch.setattr(_security.time, "time", lambda: clock["now"])
    a = {"REMOTE_ADDR": "198.51.100.1"}
    b = {"REMOTE_ADDR": "198.51.100.2"}

    assert [_security.rate_limit(a, bucket="gemini", limit=3, window_sec=60) for _ in range(4)] == [True, True, True, False]
    # Another IP has its own budget.
    assert _security.rate_limit(b, bucket="gemini", limit=3, window_sec=60) is True
    # Another bucket for the same IP has its own budget.
    assert _security.rate_limit(a, bucket="notify", limit=1, window_sec=60) is True
    assert _security.rate_limit(a, bucket="notify", limit=1, window_sec=60) is False

    # Still inside the window after 59s.
    clock["now"] = 1059.0
    assert _security.rate_limit(a, bucket="gemini", limit=3, window_sec=60) is False
    # Window rolls over after 60s -> fresh budget.
    clock["now"] = 1060.5
    assert _security.rate_limit(a, bucket="gemini", limit=3, window_sec=60) is True


def test_rate_limit_prunes_stale_keys_when_table_grows(monkeypatch):
    clock = {"now": 10_000.0}
    monkeypatch.setattr(_security.time, "time", lambda: clock["now"])
    _security._RATE.clear()
    for i in range(600):
        _security._RATE[f"old:{i}"] = (100.0, 1)
    _security._RATE["gemini:198.51.100.1"] = (9_990.0, 1)
    monkeypatch.setattr(_security, "_RATE_LAST_CLEAN", 0.0)
    assert _security.rate_limit({"REMOTE_ADDR": "198.51.100.1"}, bucket="gemini", limit=5, window_sec=60) is True
    assert "old:0" not in _security._RATE
    assert "gemini:198.51.100.1" in _security._RATE
    assert len(_security._RATE) == 1


# ---------------------------------------------------------------------------
# Request body limits
# ---------------------------------------------------------------------------


def test_read_json_body_accepts_dict():
    env = make_environ("POST", {"hello": "world", "n": 1})
    assert _security.read_json_body(env) == {"hello": "world", "n": 1}


def test_read_json_body_accepts_empty_body_as_empty_dict():
    env = make_environ("POST", b"")
    assert _security.read_json_body(env) == {}
    env2 = make_environ("POST", b"{}")
    assert _security.read_json_body(env2) == {}


@pytest.mark.parametrize(
    "body",
    [
        b"not json",
        b"[1, 2, 3]",       # JSON but not an object
        b'"just a string"',
        b"null",
        b"123",
        b"\xff\xfe",        # invalid UTF-8
        b'{"a": 1,}',       # trailing comma
        b"{" + b'"a":"' + b"x" * 100 + b'"}',  # big dict, rejected by custom limit below
    ],
)
def test_read_json_body_rejects_malformed_or_non_dict(body):
    env = make_environ("POST", body)
    limit = 64 if len(body) > 64 else 8 * 1024
    assert _security.read_json_body(env, max_bytes=limit) is None


def test_read_json_body_enforces_size_limits():
    payload = json.dumps({"data": "x" * 200}).encode()
    over = make_environ("POST", payload)
    assert _security.read_json_body(over, max_bytes=100) is None
    assert _security.read_json_body(over, max_bytes=len(payload)) == json.loads(payload)

    # Declared length over the limit is rejected before reading.
    env = make_environ("POST", b"{}")
    env["CONTENT_LENGTH"] = str(10 * 1024 * 1024)
    assert _security.read_json_body(env, max_bytes=8 * 1024) is None

    # Negative / non-numeric / missing content length.
    env = make_environ("POST", b"{}")
    env["CONTENT_LENGTH"] = "-5"
    assert _security.read_json_body(env) is None
    env["CONTENT_LENGTH"] = "abc"
    assert _security.read_json_body(env) is None
    del env["CONTENT_LENGTH"]
    assert _security.read_json_body(env) == {}


def test_read_json_body_handles_stream_errors():
    class BrokenInput:
        def read(self, _n):
            raise OSError("stream exploded")

    env = make_environ("POST", b'{"a":1}')
    env["wsgi.input"] = BrokenInput()
    assert _security.read_json_body(env) is None


def test_read_json_body_ignores_trailing_bytes_beyond_length():
    import io

    env = make_environ("POST", b'{"a":1}')
    env["wsgi.input"] = io.BytesIO(b'{"a":1}{"injected":true}')
    env["CONTENT_LENGTH"] = "7"
    assert _security.read_json_body(env) == {"a": 1}


# ---------------------------------------------------------------------------
# SSRF helpers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("ip", "public"),
    [
        ("8.8.8.8", True),
        ("1.1.1.1", True),
        ("142.250.72.14", True),
        ("2606:4700:4700::1111", True),
        ("10.0.0.1", False),
        ("172.16.0.1", False),
        ("172.31.255.255", False),
        ("192.168.1.1", False),
        ("127.0.0.1", False),
        ("0.0.0.0", False),
        ("169.254.169.254", False),  # cloud metadata address
        ("100.64.0.1", False),       # carrier-grade NAT
        ("224.0.0.1", False),        # multicast
        ("240.0.0.1", False),        # reserved
        ("255.255.255.255", False),
        ("::1", False),
        ("::", False),
        ("fe80::1", False),
        ("fc00::1", False),
        ("fd12:3456:789a::1", False),
        ("::ffff:127.0.0.1", False),
        ("not-an-ip", False),
        ("", False),
        ("999.999.999.999", False),
    ],
)
def test_is_public_ip(ip, public):
    assert _security._is_public_ip(ip) is public


@pytest.fixture
def fake_dns(monkeypatch):
    """Deterministic DNS: maps host -> list of IPs (missing host => resolution failure)."""
    table = {
        "youtube.com": ["142.250.72.14", "2607:f8b0:4005:80b::200e"],
        "www.youtube.com": ["142.250.72.14"],
        "m.youtube.com": ["142.250.72.14"],
        "music.youtube.com": ["142.250.72.14"],
        "youtu.be": ["142.250.72.14"],
        "www.youtube-nocookie.com": ["142.250.72.14"],
        "i.ytimg.com": ["142.250.72.14"],
        "rr1---sn.googlevideo.com": ["142.250.72.14"],
        "localhost.youtube.com": ["127.0.0.1"],
        "intranet.youtube.com": ["10.1.2.3"],
        "mixed.youtube.com": ["142.250.72.14", "192.168.0.10"],
        "nodns.youtube.com": [],
    }
    calls: list[str] = []

    def fake_host_ips(hostname: str) -> list[str]:
        calls.append(hostname)
        return list(table.get(hostname, []))

    monkeypatch.setattr(_security, "_host_ips", fake_host_ips)
    return calls


@pytest.mark.parametrize(
    "url",
    [
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "http://youtube.com/watch?v=dQw4w9WgXcQ",
        "https://youtu.be/dQw4w9WgXcQ",
        "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
        "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
        "https://rr1---sn.googlevideo.com/videoplayback?id=1",
        "HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ",
        "  https://www.youtube.com/watch?v=dQw4w9WgXcQ  ",
        "https://www.youtube.com:443/watch?v=dQw4w9WgXcQ",
        "http://www.youtube.com:80/watch?v=dQw4w9WgXcQ",
        "https://youtube.com.",
    ],
)
def test_validate_youtube_url_accepts_youtube(url, fake_dns):
    ok, value = _security.validate_youtube_url(url)
    assert ok is True, value
    assert value == url.strip()


@pytest.mark.parametrize(
    ("url", "reason_part"),
    [
        ("", "invalid url"),
        ("   ", "invalid url"),
        ("https://www.youtube.com/watch?v=" + "a" * 2040, "invalid url"),
        ("ftp://www.youtube.com/watch?v=abc", "invalid url"),
        ("javascript:alert(1)//youtube.com", "invalid url"),
        ("data:text/html,<h1>hi</h1>", "invalid url"),
        ("file:///etc/passwd", "invalid url"),
        ("//www.youtube.com/watch?v=abc", "invalid url"),
        ("https://evil.com/watch?v=dQw4w9WgXcQ", "only YouTube"),
        ("https://youtube.com.evil.com/watch?v=x", "only YouTube"),
        ("https://evilyoutube.com/watch?v=x", "only YouTube"),
        ("https://notyoutube.com/watch?v=x", "only YouTube"),
        ("https://youtube.com@evil.com/watch?v=x", "only YouTube"),
        # Userinfo + a valid YouTube host is still rejected.
        ("https://user:pass@www.youtube.com/watch?v=x", "invalid url"),
        ("https://user@www.youtube.com/watch?v=x", "invalid url"),
        # Non-standard ports are rejected before DNS.
        ("https://www.youtube.com:8443/watch?v=x", "invalid url"),
        ("https://www.youtube.com:8080/watch?v=x", "invalid url"),
        # IP literals / local names never resolve through DNS.
        ("https://127.0.0.1/watch?v=x", "only YouTube"),
        ("https://[::1]/watch?v=x", "only YouTube"),
        ("http://localhost/watch?v=x", "only YouTube"),
        # Look-alike subdomains that resolve to private IPs or mixed answers.
        ("https://localhost.youtube.com/watch?v=x", "invalid host"),
        ("https://intranet.youtube.com/watch?v=x", "invalid host"),
        ("https://mixed.youtube.com/watch?v=x", "invalid host"),
        ("https://nodns.youtube.com/watch?v=x", "could not validate host"),
        ("https://unknown-youtube.com/watch?v=x", "only YouTube"),
    ],
)
def test_validate_youtube_url_rejects_untrusted_targets(url, reason_part, fake_dns):
    ok, reason = _security.validate_youtube_url(url)
    assert ok is False
    assert reason_part in reason


def test_validate_youtube_url_never_resolves_non_youtube_hosts(fake_dns):
    assert _security.validate_youtube_url("https://evil.com/")[0] is False
    assert fake_dns == []


def test_validate_youtube_url_dns_failure_is_fail_closed(monkeypatch):
    def boom(_host):
        raise RuntimeError("dns down")

    monkeypatch.setattr(_security, "_host_ips", boom)
    ok, reason = _security.validate_youtube_url("https://www.youtube.com/watch?v=x")
    assert ok is False
    assert reason == "could not validate host"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("dQw4w9WgXcQ", "dQw4w9WgXcQ"),
        ("  dQw4w9WgXcQ  ", "dQw4w9WgXcQ"),
        ("abc_DEF-123", "abc_DEF-123"),
        ("short", None),
        ("dQw4w9WgXcQX", None),  # 12 chars
        ("", None),
        ("dQw4w9WgXc!", None),
        ("dQw4w9WgXc Q", None),
        ("../dQw4w9Wg", None),
    ],
)
def test_sanitize_youtube_video_id(raw, expected):
    assert _security.sanitize_youtube_video_id(raw) == expected


def test_safe_error_message_never_leaks_internals(monkeypatch):
    msg = _security.safe_error_message(RuntimeError("token=SUPER_SECRET key=abc"), "request failed")
    assert msg == "request failed"
    assert "SUPER_SECRET" not in msg
    assert _security.safe_error_message(ValueError("x")) == "request failed"
    assert _security.safe_error_message(ValueError("x"), "custom fallback") == "custom fallback"


# ---------------------------------------------------------------------------
# WSGI helper smoke test (used by every endpoint)
# ---------------------------------------------------------------------------


def test_call_wsgi_helper_roundtrip():
    def app(environ, start_response):
        return _security.json_response(200, {"path": environ["PATH_INFO"]})

    status, headers, body = call_wsgi(app, make_environ("GET", b"", path="/api/ping"))
    assert status == 200
    assert json_body(body) == {"path": "/api/ping"}
    assert headers["content-type"].startswith("application/json")
