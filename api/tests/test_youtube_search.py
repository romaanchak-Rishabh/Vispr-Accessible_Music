"""Tests for api/youtube_search.py (official YouTube Data API v3 search)."""

from __future__ import annotations

import json
import sys
import types
import urllib.error
import urllib.parse

import pytest

import youtube_search
from conftest import call_wsgi, json_body, make_environ


class FakeResp:
    def __init__(self, payload, *, status=200):
        self._body = json.dumps(payload).encode('utf-8') if not isinstance(payload, (bytes, bytearray)) else bytes(payload)
        self.status = status

    def read(self, n=-1):
        if n is None or n < 0:
            data = self._body
            self._body = b''
            return data
        data = self._body[:n]
        self._body = self._body[n:]
        return data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def post(payload, *, method='POST', headers=None, remote_addr='203.0.113.10'):
    return call_wsgi(
        youtube_search.app,
        make_environ(
            method,
            payload,
            headers={'Content-Type': 'application/json', **(headers or {})},
            remote_addr=remote_addr,
            path='/api/youtube_search',
        ),
    )


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    monkeypatch.delenv('YOUTUBE_API_KEY', raising=False)
    monkeypatch.delenv('YOUTUBE_DATA_API_KEY', raising=False)
    monkeypatch.delenv('RAPIDAPI_KEY', raising=False)
    yield


def test_missing_key_returns_503_without_calling_provider(monkeypatch):
    called = []
    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', lambda *a, **k: called.append(1))
    status, _, body = post({'query': 'christmas songs', 'recency': 'week'})
    assert status == 503
    assert 'YOUTUBE_API_KEY' in json_body(body)['error']
    assert called == []


def test_blank_query_rejected(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    status, _, body = post({'query': '   '})
    assert status == 400
    assert 'missing query' in json_body(body)['error']


def test_success_parses_and_filters_results(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    seen = {}

    def fake_urlopen(req, timeout=None):
        seen['url'] = req.full_url
        seen['timeout'] = timeout
        return FakeResp({
            'items': [
                {
                    'id': {'videoId': 'abcdefghijk'},
                    'snippet': {
                        'title': '  Christmas   Song  ',
                        'channelTitle': 'Artist Name',
                        'publishedAt': '2026-12-20T10:00:00Z',
                        'thumbnails': {'medium': {'url': 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg'}},
                    },
                },
                {'id': {'videoId': 'short'}, 'snippet': {'title': 'bad id'}},
                {'id': {'videoId': 'zzzzzzzzzzz'}, 'snippet': 'not a dict'},
                {'id': 'not a dict', 'snippet': {'title': 'bad item'}},
            ],
        })

    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', fake_urlopen)
    status, headers, body = post({'query': 'christmas songs', 'recency': 'week'})
    assert status == 200
    data = json_body(body)
    assert data['source'] == 'youtube_data_api_v3'
    assert data['results'] == [{
        'videoId': 'abcdefghijk',
        'title': 'Christmas Song',
        'artist': 'Artist Name',
        'publishedAt': '2026-12-20T10:00:00Z',
        'thumbnailUrl': 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg',
        'source': 'youtube',
    }]
    params = urllib.parse.parse_qs(urllib.parse.urlparse(seen['url']).query)
    assert params['key'] == ['test-key']
    assert params['type'] == ['video']
    assert params['videoEmbeddable'] == ['true']
    assert params['q'] == ['christmas songs']
    assert 'publishedAfter' in params
    # Provider call has a bounded timeout.
    assert seen['timeout'] == youtube_search.TIMEOUT_SEC


def test_google_http_error_is_sanitized(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'super-secret-key')

    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 403, 'Forbidden', {}, None)

    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', fake_urlopen)
    status, _, body = post({'query': 'latest songs'})
    assert status == 502
    text = body.decode('utf-8')
    assert 'super-secret-key' not in text
    assert 'rejected by the official API' in json_body(body)['error']


def test_rate_limit_error_from_provider_maps_to_429(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')

    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 429, 'Too Many Requests', {}, None)

    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', fake_urlopen)
    status, _, body = post({'query': 'latest songs'})
    assert status == 429
    assert 'rate-limited' in json_body(body)['error']


def test_oversized_provider_response_rejected(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', lambda *a, **k: FakeResp(b'x' * (youtube_search.MAX_PROVIDER_BYTES + 10)))
    status, _, body = post({'query': 'latest songs'})
    assert status == 502
    assert 'too large' in json_body(body)['error']


def test_disallowed_origin_rejected(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    status, _, _ = post({'query': 'latest songs'}, headers={'Origin': 'https://evil.example'})
    assert status == 403


def test_localhost_origin_allowed(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', lambda *a, **k: FakeResp({'items': []}))
    status, headers, body = post({'query': 'latest songs'}, headers={'Origin': 'http://localhost:5173'})
    assert status == 200
    assert headers.get('access-control-allow-origin') == 'http://localhost:5173'
    assert json_body(body)['results'] == []

def _fake_search_module(calls):
    def search_youtube(query, limit=5):
        calls.append((query, limit))
        return [
            types.SimpleNamespace(id='abcdefghijk', title='  Recent   Hit ', uploader=' Channel ', duration=180, thumbnail='https://img/1.jpg'),
            types.SimpleNamespace(id='bad-id', title='bad', uploader='x', duration=0, thumbnail=''),
            types.SimpleNamespace(id='zzzzzzzzzzz', title='Second', uploader='', duration=0, thumbnail=''),
        ]
    return types.SimpleNamespace(search_youtube=search_youtube)


def test_rapidapi_fallback_used_when_no_official_key(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []
    monkeypatch.setitem(sys.modules, 'search', _fake_search_module(calls))
    status, _, body = post({'query': 'christmas songs', 'recency': 'week'})
    assert status == 200
    data = json_body(body)
    assert data['source'] == 'rapidapi_youtube_search'
    assert data['results'] == [
        {
            'videoId': 'abcdefghijk',
            'title': 'Recent Hit',
            'artist': 'Channel',
            'publishedAt': '',
            'thumbnailUrl': 'https://img/1.jpg',
            'source': 'youtube',
        },
        {
            'videoId': 'zzzzzzzzzzz',
            'title': 'Second',
            'artist': '',
            'publishedAt': '',
            'thumbnailUrl': '',
            'source': 'youtube',
        },
    ]
    assert calls == [('christmas songs', 8)]


def test_official_failure_falls_back_to_rapidapi(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []
    monkeypatch.setitem(sys.modules, 'search', _fake_search_module(calls))

    def fake_urlopen(req, timeout=None):
        raise urllib.error.HTTPError(req.full_url, 403, 'Forbidden', {}, None)

    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', fake_urlopen)
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    assert json_body(body)['source'] == 'rapidapi_youtube_search'
    assert calls


def test_rapidapi_provider_error_is_sanitized(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    def failing(query, limit=5):
        raise RuntimeError('provider exploded with secret')
    monkeypatch.setitem(sys.modules, 'search', types.SimpleNamespace(search_youtube=failing))
    status, _, body = post({'query': 'christmas songs'})
    assert status == 502
    text = body.decode('utf-8')
    assert 'secret' not in text
    assert json_body(body)['error'] == 'YouTube search is unavailable.'
