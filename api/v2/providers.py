"""Base provider interface and fallback orchestrator."""

from __future__ import annotations

import os
import time
import urllib.request
import urllib.error
import urllib.parse
import json
import ipaddress
import socket
from dataclasses import dataclass, field
from typing import Optional

RAPIDAPI_KEY = os.environ.get("RAPIDAPI_KEY", "").strip()


@dataclass
class DownloadResult:
    url: str  # direct download URL or hosted file URL
    ext: str  # m4a, mp3, mp4
    filename: str
    title: str = ""
    artist: str = ""
    thumbnail: str = ""
    duration: float = 0
    needs_fetch: bool = True  # if True, caller must fetch the URL to get bytes


@dataclass
class SearchResult:
    id: str
    title: str
    url: str
    uploader: str = ""
    duration: float = 0
    thumbnail: str = ""


class ProviderError(Exception):
    def __init__(self, provider: str, message: str):
        self.provider = provider
        self.message = message
        super().__init__(f"[{provider}] {message}")


def _rapidapi_get(host: str, path: str, params: dict | None = None, timeout: int = 30) -> dict:
    """Make a GET request to a RapidAPI endpoint."""
    if not RAPIDAPI_KEY:
        raise ProviderError("rapidapi", "RAPIDAPI_KEY not set")
    qs = "&".join(f"{k}={urllib.request.quote(str(v))}" for k, v in (params or {}).items())
    url = f"https://{host}/{path.lstrip('/')}" + (f"?{qs}" if qs else "")
    req = urllib.request.Request(url, headers={
        "X-RapidAPI-Key": RAPIDAPI_KEY,
        "X-RapidAPI-Host": host,
        "Content-Type": "application/json",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def _rapidapi_post(host: str, path: str, body: dict, timeout: int = 30) -> dict:
    """Make a POST request to a RapidAPI endpoint."""
    if not RAPIDAPI_KEY:
        raise ProviderError("rapidapi", "RAPIDAPI_KEY not set")
    url = f"https://{host}/{path.lstrip('/')}"
    data = json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "X-RapidAPI-Key": RAPIDAPI_KEY,
        "X-RapidAPI-Host": host,
        "Content-Type": "application/json",
    })
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read())


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified)


def _validate_fetch_url(url: str) -> str:
    raw = (url or "").strip()
    if not raw or len(raw) > 2048:
        raise ProviderError("fetch", "invalid url")
    parts = urlsplit(raw)
    if parts.scheme != "https":
        raise ProviderError("fetch", "unsupported url scheme")
    host = (parts.hostname or "").lower().strip(".")
    if not host or host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        raise ProviderError("fetch", "invalid host")
    if parts.username or parts.password:
        raise ProviderError("fetch", "invalid url")
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception as exc:
        raise ProviderError("fetch", "host resolution failed") from exc
    addrs = []
    for info in infos:
        addr = info[4][0]
        if addr not in addrs:
            addrs.append(addr)
    if not addrs or any(not _is_public_ip(a) for a in addrs):
        raise ProviderError("fetch", "host not allowed")
    return raw


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch_url_bytes(url: str, timeout: int = 120, max_bytes: int = 200 * 1024 * 1024) -> bytes:
    """Download raw bytes from a URL. Blocks private/internal targets (SSRF)."""
    current = url
    opener = urllib.request.build_opener(_NoRedirect)
    for _ in range(5):
        safe_url = _validate_fetch_url(current)
        req = urllib.request.Request(safe_url, headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Accept": "*/*",
        })
        try:
            resp = opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            # Validate redirect target manually before following.
            if e.code in (301, 302, 303, 307, 308):
                loc = (e.headers.get("Location") or "").strip()
                if not loc:
                    raise ProviderError("fetch", "redirect blocked")
                # resolve relative redirects
                current = urllib.parse.urljoin(safe_url, loc)
                continue
            raise
        with resp:
            final_url = resp.geturl() or safe_url
            _validate_fetch_url(final_url)
            clen = resp.headers.get("Content-Length")
            if clen and clen.isdigit() and int(clen) > max_bytes:
                raise ProviderError("fetch", "file too large")
            chunks = []
            total = 0
            while True:
                chunk = resp.read(64 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise ProviderError("fetch", "file too large")
                chunks.append(chunk)
            return b"".join(chunks)
    raise ProviderError("fetch", "too many redirects")


# ---------------------------------------------------------------------------
# Provider registry
# ---------------------------------------------------------------------------

_download_providers: list = []
_search_providers: list = []


def register_download_provider(cls):
    _download_providers.append(cls())
    return cls


def register_search_provider(cls):
    _search_providers.append(cls())
    return cls


def get_download_providers() -> list:
    return list(_download_providers)


def get_search_providers() -> list:
    return list(_search_providers)
