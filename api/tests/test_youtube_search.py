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
        params = urllib.parse.parse_qs(urllib.parse.urlparse(req.full_url).query)
        if params.get('q') != ['christmas songs']:
            # Supplemental single-song queries are not part of this assertion.
            return FakeResp({'items': []})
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
    # Fewer than 8 single songs: supplemental official audio/video queries run and add no new IDs.
    assert calls == [
        ('christmas songs', 20),
        ('christmas songs official audio', 20),
        ('christmas songs official video', 20),
    ]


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


def test_rapidapi_fallback_filters_compilations_and_long_videos(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []
    def search_youtube(query, limit=5):
        calls.append((query, limit))
        return [
            types.SimpleNamespace(id='abcdefghijk', title='Wham! - Last Christmas (Official Video)', uploader='Wham!', duration=264, thumbnail=''),
            types.SimpleNamespace(id='bcdefghijkl', title='Top 50 Christmas Songs of All Time', uploader='Comp', duration=300, thumbnail=''),
            types.SimpleNamespace(id='cdefghijklm', title='Christmas Jukebox', uploader='Comp', duration=0, thumbnail=''),
            types.SimpleNamespace(id='defghijklmn', title='A Very Long Single Song', uploader='Band', duration=601, thumbnail=''),
            types.SimpleNamespace(id='efghijklmno', title='Mariah Carey - All I Want for Christmas Is You', uploader='Mariah Carey', duration=241, thumbnail=''),
        ]
    monkeypatch.setitem(sys.modules, 'search', types.SimpleNamespace(search_youtube=search_youtube))
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    data = json_body(body)
    assert [r['videoId'] for r in data['results']] == ['abcdefghijk', 'efghijklmno']
    assert calls == [
        ('christmas songs', 20),
        ('christmas songs official audio', 20),
        ('christmas songs official video', 20),
    ]


def test_supplemental_queries_fill_limit_with_distinct_single_songs(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []
    base_songs = [
        types.SimpleNamespace(id='abcdefghijk', title='Wham! - Last Christmas (Official Video)', uploader='Wham!', duration=264, thumbnail=''),
        types.SimpleNamespace(id='bcdefghijkl', title='Top 50 Christmas Songs of All Time', uploader='Comp', duration=7200, thumbnail=''),
    ]
    audio_songs = [
        types.SimpleNamespace(id='cdefghijklm', title='Mariah Carey - All I Want for Christmas Is You (Official Audio)', uploader='Mariah Carey', duration=241, thumbnail=''),
        types.SimpleNamespace(id='abcdefghijk', title='Duplicate Video', uploader='Dup', duration=200, thumbnail=''),
        types.SimpleNamespace(id='defghijklmn', title='Best Christmas Songs 2026', uploader='Comp', duration=300, thumbnail=''),
    ]
    video_songs = [
        types.SimpleNamespace(id='efghijklmno', title='Michael Buble - It\'s Beginning To Look A Lot Like Christmas', uploader='Michael Buble', duration=208, thumbnail=''),
        types.SimpleNamespace(id='cdefghijklm', title='Duplicate From Official Audio', uploader='Dup', duration=200, thumbnail=''),
    ]

    def search_youtube(query, limit=5):
        calls.append((query, limit))
        return {
            'christmas songs': base_songs,
            'christmas songs official audio': audio_songs,
            'christmas songs official video': video_songs,
        }.get(query, [])

    monkeypatch.setitem(sys.modules, 'search', types.SimpleNamespace(search_youtube=search_youtube))
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    data = json_body(body)
    # Distinct single songs only: compilation filtered, duplicates across queries removed.
    assert [r['videoId'] for r in data['results']] == ['abcdefghijk', 'cdefghijklm', 'efghijklmno']
    assert [c[0] for c in calls] == ['christmas songs', 'christmas songs official audio', 'christmas songs official video']


def test_supplemental_queries_stop_when_limit_filled(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []

    def search_youtube(query, limit=5):
        calls.append((query, limit))
        if query == 'christmas songs':
            return [types.SimpleNamespace(id=f'song{i:07d}'[:11], title=f'Christmas Song {i}', uploader='Artist', duration=200, thumbnail='') for i in range(12)]
        return [types.SimpleNamespace(id='zzzzzzzzzzz', title='Extra Song', uploader='Artist', duration=200, thumbnail='')]

    monkeypatch.setitem(sys.modules, 'search', types.SimpleNamespace(search_youtube=search_youtube))
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    assert len(json_body(body)['results']) == 8
    # Base query already had enough single songs: no supplemental provider calls.
    assert calls == [('christmas songs', 20)]


def test_supplemental_query_failure_keeps_primary_results(monkeypatch):
    monkeypatch.setenv('RAPIDAPI_KEY', 'test-rapid-key')
    calls = []

    def search_youtube(query, limit=5):
        calls.append(query)
        if query == 'christmas songs':
            return [types.SimpleNamespace(id='abcdefghijk', title='Wham! - Last Christmas (Official Video)', uploader='Wham!', duration=264, thumbnail='')]
        raise RuntimeError('rate limited with secret')

    monkeypatch.setitem(sys.modules, 'search', types.SimpleNamespace(search_youtube=search_youtube))
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    data = json_body(body)
    assert [r['videoId'] for r in data['results']] == ['abcdefghijk']
    # One supplemental failure stops further extra queries; no error leaks.
    assert calls == ['christmas songs', 'christmas songs official audio']


def test_supplemental_queries_skip_already_qualified_queries():
    assert youtube_search._supplemental_queries('christmas songs') == ['christmas songs official audio', 'christmas songs official video']
    assert youtube_search._supplemental_queries('christmas songs official audio') == []
    assert youtube_search._supplemental_queries('last christmas lyrics') == []


def test_official_search_filters_compilation_titles(monkeypatch):
    monkeypatch.setenv('YOUTUBE_API_KEY', 'test-key')

    def fake_urlopen(req, timeout=None):
        return FakeResp({'items': [
            {'id': {'videoId': 'abcdefghijk'}, 'snippet': {'title': 'Wham! - Last Christmas (Official Video)', 'channelTitle': 'Wham!'}},
            {'id': {'videoId': 'bcdefghijkl'}, 'snippet': {'title': 'Top 100 Christmas Songs of All Time Playlist', 'channelTitle': 'Comp'}},
            {'id': {'videoId': 'cdefghijklm'}, 'snippet': {'title': '2 Hours of Christmas Music', 'channelTitle': 'Comp'}},
            {'id': {'videoId': 'defghijklmn'}, 'snippet': {'title': 'Mariah Carey - All I Want for Christmas Is You', 'channelTitle': 'Mariah Carey'}},
        ]})

    monkeypatch.setattr(youtube_search.urllib.request, 'urlopen', fake_urlopen)
    status, _, body = post({'query': 'christmas songs'})
    assert status == 200
    assert [r['videoId'] for r in json_body(body)['results']] == ['abcdefghijk', 'defghijklmn']


@pytest.mark.parametrize('title,duration,expected', [
    ('Wham! - Last Christmas (Official Video)', 264, True),
    ('Top 50 Christmas Songs of All Time', 300, False),
    ('Top Christmas Songs', 300, False),
    ('Christmas Songs Playlist', 300, False),
    ('Non-Stop Arijit Singh Jukebox 2026', 300, False),
    ('Arijit Singh Mashup 2025', 300, False),
    ('Best Of Arijit Singh 2024', 300, False),
    ('2 Hours of Christmas Music', 300, False),
    ('A Very Long Single Song', 601, False),
    ('A Very Long Single Song', 600, True),
    ('Valid Song', None, True),
])
def test_is_single_song_filter(title, duration, expected):
    assert youtube_search.is_single_song(title, duration) is expected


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
