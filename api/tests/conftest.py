"""Shared pytest fixtures/helpers for the Vercel Python API tests."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path
from typing import Any

import pytest

API_DIR = Path(__file__).resolve().parents[1]
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

import _security  # noqa: E402


def make_environ(
    method: str = "POST",
    body: Any = b"",
    headers: dict[str, str] | None = None,
    *,
    remote_addr: str = "203.0.113.10",
    path: str = "/api/notify",
) -> dict[str, Any]:
    """Build a minimal PEP 3333 environ for a WSGI app."""
    if body is None:
        raw = b""
    elif isinstance(body, bytes):
        raw = body
    elif isinstance(body, str):
        raw = body.encode("utf-8")
    else:
        raw = json.dumps(body).encode("utf-8")
    environ: dict[str, Any] = {
        "REQUEST_METHOD": method,
        "PATH_INFO": path,
        "REMOTE_ADDR": remote_addr,
        "SERVER_NAME": "vispr.test",
        "SERVER_PORT": "443",
        "wsgi.url_scheme": "https",
        "wsgi.input": io.BytesIO(raw),
        "CONTENT_LENGTH": str(len(raw)),
    }
    for key, value in (headers or {}).items():
        lowered = key.lower()
        if lowered in ("content-type", "content-length"):
            environ[lowered.upper().replace("-", "_")] = value
        else:
            environ["HTTP_" + lowered.upper().replace("-", "_")] = value
    return environ


def call_wsgi(app, environ: dict[str, Any]) -> tuple[int, dict[str, str], bytes]:
    captured: dict[str, Any] = {}

    def start_response(status, response_headers, exc_info=None):  # noqa: ARG001
        captured["status"] = status
        captured["headers"] = response_headers

    result = app(environ, start_response)
    if isinstance(result, tuple) and len(result) == 3:
        # Helper-style WSGI callables return (status, headers, body) directly.
        raw_status, raw_headers, raw_body = result
        body = raw_body if isinstance(raw_body, bytes) else raw_body.encode("utf-8")
        headers = {k.lower(): v for k, v in raw_headers}
        return int(str(raw_status).split(" ", 1)[0]), headers, body
    body = b"".join(chunk if isinstance(chunk, bytes) else chunk.encode("utf-8") for chunk in result)
    headers = {k.lower(): v for k, v in captured["headers"]}
    status_code = int(str(captured["status"]).split(" ", 1)[0])
    return status_code, headers, body


def json_body(body: bytes) -> Any:
    return json.loads(body.decode("utf-8"))


@pytest.fixture(autouse=True)
def _reset_rate_limiter():
    """Every test starts with a clean in-memory rate-limit table."""
    _security._RATE.clear()
    _security._RATE_LAST_CLEAN = 0.0
    yield
    _security._RATE.clear()
    _security._RATE_LAST_CLEAN = 0.0
