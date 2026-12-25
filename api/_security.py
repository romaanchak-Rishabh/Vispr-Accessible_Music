"""Shared security helpers for Vercel Python API functions.

Goals:
- No secrets in logs/responses.
- Basic SSRF protections for user-supplied URLs.
- Bounded request bodies and simple in-memory rate limiting.
- Constant-time auth token comparison.
- CORS allowlist (env-configurable).
"""

from __future__ import annotations

import hmac
import ipaddress
import json
import os
import re
import socket
import time
from typing import Any
from urllib.parse import urlsplit

DEFAULT_ALLOWED_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
}

_YT_HOST_RE = re.compile(r"(^|\.)((youtube\.com)|(youtu\.be)|(youtube-nocookie\.com)|(ytimg\.com)|(googlevideo\.com))$", re.I)
_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")

_RATE: dict[str, tuple[float, int]] = {}
_RATE_LAST_CLEAN = 0.0


def _env_csv(name: str) -> list[str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return []
    return [x.strip() for x in raw.split(",") if x.strip()]


def allowed_origins() -> set[str]:
    configured = set(_env_csv("ALLOWED_ORIGINS"))
    # Vercel preview/prod URLs can be supplied explicitly via env.
    # Also allow same-app Vercel URLs/aliases when present.
    for name in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
        host = os.environ.get(name, "").strip()
        if host:
            configured.add(f"https://{host}")
    return DEFAULT_ALLOWED_ORIGINS | configured


def cors_origin_for(environ: dict[str, Any]) -> str | None:
    origin = (environ.get("HTTP_ORIGIN") or "").strip()
    if not origin:
        return None
    if origin in allowed_origins():
        return origin
    return None


def cors_headers(environ: dict[str, Any], *, methods: str, headers: str, allow_credentials: bool = False) -> list[tuple[str, str]]:
    origin = cors_origin_for(environ)
    # For non-browser / same-origin requests there may be no Origin.
    # Use a safe default (no wildcard when credentials are possible).
    if origin:
        out = [
            ("Access-Control-Allow-Origin", origin),
            ("Vary", "Origin"),
            ("Access-Control-Allow-Methods", methods),
            ("Access-Control-Allow-Headers", headers),
            ("Access-Control-Max-Age", "600"),
        ]
    else:
        # No Origin header: allow (same-origin/non-browser). Do not use "*".
        out = [
            ("Access-Control-Allow-Methods", methods),
            ("Access-Control-Allow-Headers", headers),
            ("Access-Control-Max-Age", "600"),
        ]
    if allow_credentials and origin:
        out.append(("Access-Control-Allow-Credentials", "true"))
    return out


def json_response(status: int, obj: dict[str, Any], *, cors: list[tuple[str, str]] | None = None, extra: list[tuple[str, str]] | None = None) -> tuple[str, list[tuple[str, str]], bytes]:
    body = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    headers = list(cors or []) + [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
    ]
    if extra:
        headers.extend(extra)
    return str(status), headers, body


def empty_response(status: int, *, cors: list[tuple[str, str]] | None = None) -> tuple[str, list[tuple[str, str]], bytes]:
    headers = list(cors or []) + [("Content-Length", "0"), ("Cache-Control", "no-store")]
    return str(status), headers, b""


def reject_disallowed_origin(environ: dict[str, Any]) -> bool:
    """Reject browser requests from unknown origins when Origin is present."""
    origin = (environ.get("HTTP_ORIGIN") or "").strip()
    if not origin:
        return False
    return origin not in allowed_origins()


def constant_time_eq(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


def authorized(environ: dict[str, Any], *, secret_env: str = "YTDLP_SECRET") -> bool:
    secret = os.environ.get(secret_env, "").strip()
    if not secret:
        # Backward-compatible: if no secret configured, do not require token.
        # Deployments should set a secret (documented).
        return True
    token = (environ.get("HTTP_X_AUTH_TOKEN") or "").strip()
    if not token:
        return False
    return constant_time_eq(token, secret)


def _trusted_proxy_hops() -> int:
    # Only trust forwarded headers when the deployment explicitly says how many
    # proxies are in front of the app. Default 0 = do not trust spoofable headers.
    raw = (os.environ.get("TRUSTED_PROXY_HOPS") or "").strip()
    if not raw:
        return 0
    try:
        return max(0, int(raw))
    except Exception:
        return 0


def client_ip(environ: dict[str, Any]) -> str:
    # Fail-safe: do not trust forwarded headers unless explicitly configured.
    hops = _trusted_proxy_hops()
    if hops > 0:
        xff = (environ.get("HTTP_X_FORWARDED_FOR") or "").strip()
        if xff:
            parts = [p.strip() for p in xff.split(",") if p.strip()]
            # A chain shorter than the trusted proxy count is malformed/untrusted:
            # fall back to REMOTE_ADDR instead of trusting a spoofable leftmost value.
            if len(parts) >= hops:
                return parts[len(parts) - hops][:80]
    return (environ.get("REMOTE_ADDR") or "unknown").strip()[:80]


def rate_limit(environ: dict[str, Any], *, bucket: str, limit: int, window_sec: int) -> bool:
    """Return True if allowed, False if rate-limited."""
    global _RATE_LAST_CLEAN
    now = time.time()
    ip = client_ip(environ)
    key = f"{bucket}:{ip}"
    # opportunistic cleanup
    if now - _RATE_LAST_CLEAN > 300 and len(_RATE) > 500:
        stale = [k for k, (ts, _) in _RATE.items() if now - ts > window_sec * 2]
        for k in stale:
            _RATE.pop(k, None)
        _RATE_LAST_CLEAN = now
    ts, count = _RATE.get(key, (now, 0))
    if now - ts > window_sec:
        ts, count = now, 0
    count += 1
    _RATE[key] = (ts, count)
    return count <= limit


def read_json_body(environ: dict[str, Any], *, max_bytes: int = 16 * 1024) -> dict[str, Any] | None:
    try:
        raw_len = environ.get("CONTENT_LENGTH") or "0"
        length = int(raw_len)
    except Exception:
        return None
    if length < 0 or length > max_bytes:
        return None
    try:
        body = environ.get("wsgi.input").read(length) if length else b"{}"
    except Exception:
        return None
    if not body:
        return {}
    if len(body) > max_bytes:
        return None
    try:
        data = json.loads(body.decode("utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    return data


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
        or not ip.is_global
    )


def _host_ips(hostname: str) -> list[str]:
    # Resolve both A/AAAA where available.
    ips: list[str] = []
    try:
        infos = socket.getaddrinfo(hostname, None)
    except Exception:
        return []
    for info in infos:
        addr = info[4][0]
        if addr not in ips:
            ips.append(addr)
    return ips


def validate_youtube_url(raw: str) -> tuple[bool, str]:
    """Allow only http(s) YouTube/youtu.be URLs with a public DNS target."""
    url = (raw or "").strip()
    if not url or len(url) > 2048:
        return False, "invalid url"
    try:
        parts = urlsplit(url)
    except Exception:
        return False, "invalid url"
    if parts.scheme not in ("http", "https"):
        return False, "invalid url"
    host = (parts.hostname or "").lower().strip(".")
    if not host or not _YT_HOST_RE.search(host):
        return False, "only YouTube URLs are supported"
    if parts.username or parts.password:
        return False, "invalid url"
    port = parts.port
    if port and port not in (80, 443):
        return False, "invalid url"

    # Block direct IP literals and local hostnames.
    try:
        ipaddress.ip_address(host)
        return False, "invalid host"
    except ValueError:
        pass
    if host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False, "invalid host"

    try:
        ips = _host_ips(host)
    except Exception:
        return False, "could not validate host"
    if not ips:
        return False, "could not validate host"
    if any(not _is_public_ip(ip) for ip in ips):
        return False, "invalid host"
    return True, url


def sanitize_youtube_video_id(raw: str) -> str | None:
    vid = (raw or "").strip()
    if not _YT_ID_RE.match(vid):
        return None
    return vid


def safe_error_message(exc: Exception, fallback: str = "request failed") -> str:
    # Never expose internal exception details to clients.
    return fallback
