"""Security tests for the yt-dlp server push helpers."""

from __future__ import annotations

import importlib.util
import socket
import sys
from pathlib import Path


SERVER_APP = Path(__file__).resolve().parents[2] / "server" / "app.py"
SPEC = importlib.util.spec_from_file_location("vispr_server_app", SERVER_APP)
assert SPEC and SPEC.loader
SERVER = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = SERVER
SPEC.loader.exec_module(SERVER)


def _dns_for(address):
    def resolve(_hostname, _port, *, type):
        assert type == socket.SOCK_STREAM
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443))]
    return resolve


def test_push_endpoint_rejects_http(monkeypatch):
    monkeypatch.setattr(SERVER.socket, "getaddrinfo", _dns_for("8.8.8.8"))
    assert SERVER._public_push_endpoint("http://push.example.com/subscription") is None


def test_push_endpoint_rejects_loopback_and_private(monkeypatch):
    monkeypatch.setattr(SERVER.socket, "getaddrinfo", _dns_for("127.0.0.1"))
    assert SERVER._public_push_endpoint("https://push.example.com/subscription") is None

    monkeypatch.setattr(SERVER.socket, "getaddrinfo", _dns_for("10.0.0.8"))
    assert SERVER._public_push_endpoint("https://push.example.com/subscription") is None


def test_push_endpoint_rejects_localhost_aliases():
    assert SERVER._public_push_endpoint("https://localhost/subscription") is None
    assert SERVER._public_push_endpoint("https://service.local/subscription") is None
    assert SERVER._public_push_endpoint("https://127.0.0.1/subscription") is None
    assert SERVER._public_push_endpoint("https://[::1]/subscription") is None


def test_push_endpoint_accepts_public_https(monkeypatch):
    monkeypatch.setattr(SERVER.socket, "getaddrinfo", _dns_for("8.8.8.8"))
    endpoint = "https://push.example.com/subscription"
    assert SERVER._public_push_endpoint(endpoint) == endpoint


def test_push_endpoint_rejects_credentials_fragment_and_nonstandard_port(monkeypatch):
    monkeypatch.setattr(SERVER.socket, "getaddrinfo", _dns_for("8.8.8.8"))
    assert SERVER._public_push_endpoint("https://user:pass@push.example.com/subscription") is None
    assert SERVER._public_push_endpoint("https://push.example.com/subscription#fragment") is None
    assert SERVER._public_push_endpoint("https://push.example.com:8443/subscription") is None
