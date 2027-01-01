"""
Minimal yt-dlp HTTP bridge for the Music PWA.

Endpoints (POST, JSON):
  /api/resolve   { "url": "<youtube video or playlist url>" }
                 -> { "items": [ { "id", "title", "webpage_url", "uploader", "duration", "thumbnail", "playlist_title" } ] }

  /api/resolve_v2 { "url": "<youtube video or playlist url>" }
                 -> same as /api/resolve, but tries API providers first

  /api/info      { "url": "<single youtube video url>" }
                 -> { "description", "tags", "year", "artist", "title" }

  /api/download  { "url": "<single youtube video url>" }
                 -> audio file bytes (m4a/webm)

  /api/download_v2 { "url": "<single youtube video url>", "format": "mp3" }
                 -> audio file bytes, tries API providers first

Auth: set YTDLP_SECRET env var to require header "x-auth-token: <secret>".

V2 API providers (set env vars):
  RAPIDAPI_KEY   RapidAPI key for KvnqPoza, YTStream, Search API

Run locally:
  pip install yt-dlp
  python server/app.py            # listens on :8080

Docker:
  docker build -t music-ytdlp ./server
  docker run -p 8080:8080 -e YTDLP_SECRET=mysecret music-ytdlp
"""

import io
import json
import os
import re
import hmac
import ipaddress
import socket
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

# ── Firebase Admin (optional — enables push notifications) ──────────────
_firebase_app = None
_push_tokens_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "push-tokens.json")
_push_tokens_lock = threading.Lock()

# ── VAPID keys for Web Push (auto-generated on first run) ──────────────
_vapid_keys_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vapid-keys.json")
_vapid_pub_cache = None


def _public_push_endpoint(endpoint):
    """Validate a Web Push endpoint without allowing it to target local services."""
    if not isinstance(endpoint, str):
        return None
    endpoint = endpoint.strip()
    if not endpoint or len(endpoint) > 2048:
        return None
    try:
        parts = urlsplit(endpoint)
        hostname = parts.hostname
        port = parts.port
    except (TypeError, ValueError):
        return None
    if parts.scheme.lower() != "https" or not hostname:
        return None
    if parts.username or parts.password or parts.fragment:
        return None
    if port not in (None, 443):
        return None

    hostname = hostname.rstrip(".").lower()
    if hostname == "localhost" or hostname.endswith(".localhost") or hostname.endswith(".local"):
        return None

    try:
        addresses = {info[4][0] for info in socket.getaddrinfo(hostname, 443, type=socket.SOCK_STREAM)}
    except socket.gaierror:
        return None
    if not addresses:
        return None

    for address in addresses:
        try:
            ip = ipaddress.ip_address(address.split("%", 1)[0])
        except ValueError:
            return None
        if not ip.is_global:
            return None
    return endpoint


def _init_firebase():
    """Initialize Firebase Admin SDK if service-account file is present."""
    global _firebase_app  # noqa: PLW0603
    if _firebase_app is not None:
        return _firebase_app is not None
    sa_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "firebase-service-account.json")
    if not os.path.isfile(sa_path):
        return False
    try:
        import firebase_admin  # type: ignore[import-untyped]
        from firebase_admin import credentials  # type: ignore[import-untyped]
        cred = credentials.Certificate(sa_path)
        _firebase_app = firebase_admin.initialize_app(cred)
        print("[push] Firebase Admin initialized")
        return True
    except Exception as exc:
        print(f"[push] Firebase init failed: {exc}")
        _firebase_app = False
        return False


def _load_tokens():
    with _push_tokens_lock:
        if os.path.isfile(_push_tokens_path):
            with open(_push_tokens_path) as f:
                return json.load(f)
        return []


def _save_tokens(tokens):
    with _push_tokens_lock:
        with open(_push_tokens_path, "w") as f:
            json.dump(tokens, f)


def _ensure_vapid_keys():
    """Load or generate VAPID key pair. Returns (pub_b64, priv_b64)."""
    global _vapid_pub_cache  # noqa: PLW0603
    if _vapid_pub_cache:
        return _vapid_pub_cache
    if os.path.isfile(_vapid_keys_path):
        with open(_vapid_keys_path) as f:
            keys = json.load(f)
        _vapid_pub_cache = (keys["public"], keys["private"])
        return _vapid_pub_cache
    # Generate new key pair using ecdsa
    import base64
    from ecdsa import SigningKey, NIST256p  # type: ignore[import-untyped]
    sk = SigningKey.generate(curve=NIST256p)
    pk = sk.get_verifying_key()
    # Web Push requires 65-byte uncompressed point (04 || x || y)
    raw = b"\x04" + pk.to_string()
    pub = base64.urlsafe_b64encode(raw).rstrip(b"=").decode()
    priv = base64.urlsafe_b64encode(sk.to_string()).rstrip(b"=").decode()
    with open(_vapid_keys_path, "w") as f:
        json.dump({"public": pub, "private": priv}, f)
    _vapid_pub_cache = (pub, priv)
    print(f"[push] Generated VAPID keys → {_vapid_keys_path}")
    return _vapid_pub_cache


def _send_webpush(subscription_info, payload_json):
    """Send a Web Push notification to a single subscription."""
    endpoint = _public_push_endpoint(subscription_info.get("endpoint") if isinstance(subscription_info, dict) else None)
    if not endpoint:
        print("[push] Rejected unsafe web-push endpoint")
        return False
    subscription_info = dict(subscription_info)
    subscription_info["endpoint"] = endpoint
    try:
        from pywebpush import webpush  # type: ignore[import-untyped]
        import requests

        class _NoRedirectSession(requests.Session):
            def post(self, url, **kwargs):
                kwargs["allow_redirects"] = False
                return super().post(url, **kwargs)

        _, priv_b64 = _ensure_vapid_keys()
        webpush(
            subscription_info,
            payload_json.encode(),
            vapid_private_key=priv_b64,
            vapid_claims={"sub": "mailto:noreply@example.com"},
            ttl=86400,
            timeout=10,
            requests_session=_NoRedirectSession(),
        )
        return True
    except ImportError:
        pass
    except Exception as exc:
        print(f"[push] webpush failed: {exc}")
        return False
    # Minimal fallback using urllib (no encryption — works for empty payloads)
    try:
        class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        opener = urllib.request.build_opener(_NoRedirectHandler)
        req = urllib.request.Request(
            endpoint,
            data=payload_json.encode() if payload_json else b"",
            method="POST",
        )
        req.add_header("TTL", "86400")
        opener.open(req, timeout=10)
        return True
    except Exception as exc:
        print(f"[push] webpush failed: {exc}")
        return False


def _send_fcm_push(title, body, url="/"):
    """Send a push notification to all registered tokens/subscriptions. Returns count sent."""
    tokens = _load_tokens()
    if not tokens:
        return 0
    payload = json.dumps({"title": title, "body": body, "url": url})

    # Check if Firebase is available
    if _init_firebase():
        from firebase_admin import messaging  # type: ignore[import-untyped]
        messages = []
        for t in tokens:
            if isinstance(t, dict) and "endpoint" in t:
                # Web Push subscription
                continue
            messages.append(messaging.Message(
                notification=messaging.Notification(title=title, body=body),
                data={"url": url},
                token=t if isinstance(t, str) else t.get("token", ""),
            ))
        if messages:
            sent = 0
            bad_tokens = []
            for i in range(0, len(messages), 500):
                batch = messages[i : i + 500]
                resp = messaging.send_each(batch)
                sent += resp.success_count
                for idx, r in enumerate(resp.responses):
                    if not r.success:
                        tok = tokens[i + idx] if (i + idx) < len(tokens) else None
                        if tok:
                            bad_tokens.append(tok)
            if bad_tokens:
                remaining = [t for t in tokens if t not in bad_tokens]
                _save_tokens(remaining)
            return sent

    # Web Push path — send to all subscription-type entries
    sent = 0
    failed_subs = []
    for t in tokens:
        if isinstance(t, dict) and "endpoint" in t:
            if _send_webpush(t, payload):
                sent += 1
            else:
                failed_subs.append(t)
    if failed_subs:
        remaining = [t for t in tokens if t not in failed_subs]
        _save_tokens(remaining)
        print(f"[push] Cleaned {len(failed_subs)} dead subscription(s)")
    print(f"[push] Sent push to {sent}/{len(tokens)} device(s)")
    return sent

# Load .env file from project root for local dev (`python server/app.py`), or only
# when explicitly enabled elsewhere. This avoids accidentally importing unrelated
# local secrets in hosted environments while keeping local dev parity with Vercel.
if os.environ.get("LOAD_DOTENV", "").strip().lower() in {"1", "true", "yes"} or __name__ == "__main__":
    _env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".env")
    if os.path.isfile(_env_path):
        with open(_env_path) as _f:
            for _line in _f:
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    _v = _v.strip()
                    if len(_v) >= 2 and _v[0] == _v[-1] and _v[0] in ('"', "'"):
                        _v = _v[1:-1]
                    os.environ.setdefault(_k.strip(), _v)

try:
    from yt_dlp import YoutubeDL
except ImportError:
    raise SystemExit("yt-dlp is required: pip install yt-dlp")

SECRET = os.environ.get("YTDLP_SECRET", "").strip()
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")


def clean_err(msg):
    return ANSI_RE.sub("", msg)
PORT = int(os.environ.get("PORT", "8080"))
AUDIO_FORMAT = "bestaudio[ext=m4a]/bestaudio[acodec!=none]/best"
MAX_PLAYLIST = 300
# Player clients tried in order (after the default) when YouTube bot-checks us.
# tv_embedded / mediaconnect are currently the least-challenged clients on datacenter IPs;
# visionos (JS-less, no PO token needed) is already tried by yt-dlp's default.
FALLBACK_CLIENTS = [
    c.strip()
    for c in os.environ.get("YTDLP_PLAYER_CLIENT", "tv_embedded,mediaconnect,android,android_vr").split(",")
    if c.strip()
]
# Optional anti-bot-check credentials:
#   YTDLP_PO_TOKEN      comma-separated "CLIENT.CONTEXT+TOKEN" entries (e.g. "mweb.gvs+abc123")
#   YTDLP_VISITOR_DATA  visitor_data value captured from a logged-in browser session


def auth_configured():
    return bool(SECRET)


def check_auth(headers):
    if not SECRET:
        return False
    token = (headers.get("X-Auth-Token", "") or "").strip()
    if not token:
        return False
    return hmac.compare_digest(token, SECRET)


def _cookie_opts():
    opts = {}
    raw = os.environ.get("YTDLP_COOKIES", "").strip()
    path = os.environ.get("YTDLP_COOKIES_FILE", "").strip()
    from_browser = os.environ.get("YTDLP_COOKIES_FROM_BROWSER", "").strip()
    if raw:
        f = tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False)
        f.write(raw.replace("\\n", "\n"))
        f.close()
        opts["cookiefile"] = f.name
    elif path:
        opts["cookiefile"] = path
    elif from_browser:
        parts = from_browser.split(":")
        opts["cookiesfrombrowser"] = tuple(parts)
    return opts


def _po_token_opts():
    """PO token / visitor data extractor args from env (yt-dlp matches them per client itself)."""
    ea = {}
    po = os.environ.get("YTDLP_PO_TOKEN", "").strip()
    if po:
        tokens = [t.strip() for t in po.split(",") if "+" in t]
        if tokens:
            ea["po_token"] = tokens
    vd = os.environ.get("YTDLP_VISITOR_DATA", "").strip()
    if vd:
        ea["visitor_data"] = [vd]
    return ea


def _opts_for(client, extra=None):
    opts = {"quiet": True, "no_warnings": True, "ignoreconfig": True}
    opts.update(_cookie_opts())
    extra = dict(extra or {})
    client_list = [client] if client else None
    ea = extra.pop("extractor_args", {})
    youtube_ea = _po_token_opts()
    if client_list:
        youtube_ea["player_client"] = client_list
    if youtube_ea:
        ea["youtube"] = {**ea.get("youtube", {}), **youtube_ea}
    if ea:
        opts["extractor_args"] = ea
    opts.update(extra)
    return opts


def _run_with_fallback(fn):
    errors = []
    for client in [None] + FALLBACK_CLIENTS:
        try:
            return fn(client)
        except Exception as exc:  # noqa: BLE001
            msg = str(exc)
            errors.append(f"[{client or 'default'}] {clean_err(msg)}")
            if (
                'Sign in to confirm' in msg
                or 'not a bot' in msg
                or 'playerscripts' in msg
                or 'needs to be reloaded' in msg
                or 'Requested format' in msg
                or 'DRM protected' in msg
            ):
                continue
            raise
    raise RuntimeError(
        "YouTube rejected all player clients (bot-check). "
        "Fix: set YTDLP_COOKIES_FROM_BROWSER=chrome (or firefox/edge), "
        "provide cookies.txt via YTDLP_COOKIES_FILE, or pass a PO token via "
        "YTDLP_PO_TOKEN + YTDLP_VISITOR_DATA. Details: " + " | ".join(errors[-2:])
    )


def normalize_url(url):
    """Radio/auto-generated mixes (list=RD...) expand endlessly; import them as a single video."""
    if "list=RD" in url:
        m = re.search(r"[?&]v=([\w-]{11})", url)
        if m:
            return f"https://www.youtube.com/watch?v={m.group(1)}"
    return url


def _fetch_thumb(video_id):
    if not video_id:
        return None
    for name in ("maxresdefault.jpg", "hqdefault.jpg"):
        try:
            req = urllib.request.Request(
                f"https://i.ytimg.com/vi/{video_id}/{name}",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=10) as r:
                data = r.read()
            if data:
                return data
        except Exception:  # noqa: BLE001
            continue
    return None


def _tag_m4a(path, info):
    """Embed title/artist/album/cover art into an .m4a via mutagen (no ffmpeg needed)."""
    try:
        from mutagen.mp4 import MP4, MP4Cover

        tags = MP4(path)
        if tags.tags is None:
            tags.add_tags()
        t = tags.tags
        title = info.get("title")
        artist = info.get("uploader") or info.get("channel") or info.get("uploader_id")
        album = info.get("playlist_title") or info.get("album")
        if title:
            t["\xa9nam"] = [title]
        if artist:
            t["\xa9ART"] = [artist]
            t["aART"] = [artist]
        if album:
            t["\xa9alb"] = [album]
        cover = _fetch_thumb(info.get("id"))
        if cover:
            t["covr"] = [MP4Cover(cover, imageformat=MP4Cover.FORMAT_JPEG)]
        tags.save()
    except Exception as exc:  # noqa: BLE001
        print("[ytdlp-server] tagging failed:", exc)


def handle_resolve(payload):
    raw = (payload.get("url", "") or "").strip() if isinstance(payload, dict) else ""
    try:
        raw = _validate_public_url(raw, allowed_hosts={"youtube.com","youtu.be","youtube-nocookie.com","m.youtube.com","music.youtube.com","www.youtube.com"})
    except Exception:
        return 400, {"error": "invalid or unsupported url"}
    url = normalize_url(raw)
    if not url:
        return 400, {"error": "invalid or unsupported url"}

    def attempt(client):
        opts = _opts_for(client, {"skip_download": True, "extract_flat": "in_playlist", "noplaylist": False})
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if info is None:
            raise RuntimeError("yt-dlp returned nothing")
        return _info_to_items(info, url)

    try:
        items = _run_with_fallback(attempt)
    except Exception:
        return 502, {"error": "request failed"}
    return 200, {"items": items}


def _info_to_items(info, url):
    playlist_title = info.get("title") if info.get("_type") == "playlist" else None
    entries = info.get("entries") or [info]
    items = []
    for e in entries:
        if e is None:
            continue
        thumbs = e.get("thumbnails") or []
        thumb = thumbs[-1].get("url") if thumbs else None
        items.append(
            {
                "id": e.get("id"),
                "title": e.get("title"),
                "webpage_url": e.get("webpage_url")
                or (f"https://www.youtube.com/watch?v={e['id']}" if e.get("id") else url),
                "uploader": e.get("uploader") or e.get("channel") or e.get("uploader_id"),
                "duration": e.get("duration"),
                "thumbnail": thumb,
                "playlist_title": playlist_title,
            }
        )
        if len(items) >= MAX_PLAYLIST:
            break
    return items


def handle_info(payload):
    """Full (non-flat) extraction of a single video -> { description, tags, year, artist }.

    The /api/resolve endpoint uses extract_flat (fast for playlists), which omits
    description/tags. This endpoint does a full extraction for ONE video so the
    PWA can refine metadata from the YouTube description when iTunes has nothing
    (common for Indian/regional songs).
    """
    raw = (payload.get("url", "") or "").strip() if isinstance(payload, dict) else ""
    try:
        raw = _validate_public_url(raw, allowed_hosts={"youtube.com","youtu.be","youtube-nocookie.com","m.youtube.com","music.youtube.com","www.youtube.com"})
    except Exception:
        return 400, {"error": "invalid or unsupported url"}
    url = normalize_url(raw)
    if not url:
        return 400, {"error": "invalid or unsupported url"}

    def attempt(client):
        opts = _opts_for(client, {"skip_download": True, "noplaylist": True})
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if info is None:
            raise RuntimeError("yt-dlp returned nothing")
        return info

    try:
        info = _run_with_fallback(attempt)
    except Exception:
        return 502, {"error": "request failed"}

    year = None
    for key in ("release_year", "release_date"):
        val = info.get(key)
        if val:
            m = re.search(r"(\d{4})", str(val))
            if m:
                year = int(m.group(1))
                break
    if year is None:
        ud = info.get("upload_date")
        if ud and isinstance(ud, str) and len(ud) >= 4 and ud[:4].isdigit():
            year = int(ud[:4])

    return 200, {
        "description": info.get("description") or "",
        "tags": info.get("tags") or [],
        "year": year,
        "artist": info.get("artist")
        or info.get("album_artist")
        or info.get("creator")
        or info.get("uploader")
        or info.get("channel"),
        "title": info.get("title"),
    }


def handle_download(payload):
    raw = (payload.get("url", "") or "").strip() if isinstance(payload, dict) else ""
    try:
        raw = _validate_public_url(raw, allowed_hosts={"youtube.com","youtu.be","youtube-nocookie.com","m.youtube.com","music.youtube.com","www.youtube.com"})
    except Exception:
        return None, (400, {"error": "invalid or unsupported url"})
    url = normalize_url(raw)
    if not url:
        return None, (400, {"error": "invalid or unsupported url"})
    tmpdir = tempfile.mkdtemp(prefix="ytdlp-")

    def attempt(client):
        opts = _opts_for(
            client,
            {
                "format": AUDIO_FORMAT,
                "outtmpl": os.path.join(tmpdir, "%(id)s.%(ext)s"),
                "noplaylist": True,
                "max_filesize": 200 * 1024 * 1024,
            },
        )
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
        filename = None
        for f in info.get("requested_formats") or [info]:
            fn = f.get("filepath") or f.get("_filename") or f.get("filename")
            if fn and os.path.exists(fn):
                filename = fn
                break
        if not filename:
            candidates = os.listdir(tmpdir)
            if not candidates:
                raise RuntimeError("download produced no file")
            filename = os.path.join(tmpdir, candidates[0])
        ext = os.path.splitext(filename)[1].lstrip(".") or "m4a"
        if ext in ("m4a", "mp4"):
            _tag_m4a(filename, info)
        with open(filename, "rb") as fh:
            data = fh.read()
        base = "".join(c if c.isalnum() or c in " -_" else "_" for c in (info.get("title") or "song"))
        return ("binary", data, ext, f"{base[:120]}.{ext}")

    try:
        return _run_with_fallback(attempt), None
    except Exception:
        return None, (502, {"error": "download failed"})
    finally:
        try:
            for name in os.listdir(tmpdir):
                os.remove(os.path.join(tmpdir, name))
            os.rmdir(tmpdir)
        except OSError:
            pass


def cleanup_dir(path):
    try:
        for name in os.listdir(path):
            os.remove(os.path.join(path, name))
        os.rmdir(path)
    except OSError:
        pass


def _allowed_origins_server():
    raw = os.environ.get("ALLOWED_ORIGINS", "").strip()
    configured = {x.strip() for x in raw.split(",") if x.strip()} if raw else set()
    defaults = {
        "http://localhost:5173", "http://127.0.0.1:5173",
        "http://localhost:4173", "http://127.0.0.1:4173",
        "http://localhost:8080", "http://127.0.0.1:8080",
    }
    return defaults | configured


def _origin_allowed_server(origin: str) -> bool:
    if not origin:
        return True
    return origin in _allowed_origins_server()


def _is_public_ip(ip_str: str) -> bool:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_reserved or ip.is_unspecified)


def _validate_public_url(raw: str, *, allowed_hosts=None, allow_any_public_https=False) -> str:
    url = (raw or "").strip()
    if not url or len(url) > 2048:
        raise ValueError("invalid url")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise ValueError("invalid url")
    host = (parts.hostname or "").lower().strip(".")
    if not host or host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        raise ValueError("invalid url")
    if parts.username or parts.password:
        raise ValueError("invalid url")
    if parts.port and parts.port not in (80, 443):
        raise ValueError("invalid url")
    if allowed_hosts is not None:
        ok = any(host == h or host.endswith("." + h) for h in allowed_hosts)
        if not ok:
            raise ValueError("unsupported host")
    if not allow_any_public_https and allowed_hosts is None:
        raise ValueError("unsupported host")
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception as e:
        raise ValueError("invalid host") from e
    addrs = []
    for info in infos:
        addr = info[4][0]
        if addr not in addrs:
            addrs.append(addr)
    if not addrs or any(not _is_public_ip(a) for a in addrs):
        raise ValueError("invalid host")
    return url


_RATE = {}
_RATE_LOCK = threading.Lock()

def _rate_limit(ip: str, bucket: str, limit: int, window_sec: int) -> bool:
    now = time.time()
    key = f"{bucket}:{ip}"
    with _RATE_LOCK:
        ts, count = _RATE.get(key, (now, 0))
        if now - ts > window_sec:
            ts, count = now, 0
        count += 1
        _RATE[key] = (ts, count)
        if len(_RATE) > 1000:
            stale = [k for k,(t,_) in _RATE.items() if now - t > window_sec*2]
            for k in stale[:500]:
                _RATE.pop(k, None)
    return count <= limit


_API_HELPERS = {}


def _get_api_helper(filename):
    """Load a shared api/<filename> module once (local dev parity with Vercel)."""
    if filename in _API_HELPERS:
        return _API_HELPERS[filename]
    import importlib.util
    import sys

    api_dir = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api"))
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    spec = importlib.util.spec_from_file_location("vispr_" + os.path.splitext(filename)[0] + "_api", os.path.join(api_dir, filename))
    if spec is None or spec.loader is None:
        raise RuntimeError(filename + " unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _API_HELPERS[filename] = module
    return module


_GEMINI_HELPER = None


def _get_gemini_helper():
    """Load the shared api/gemini.py implementation once."""
    global _GEMINI_HELPER
    if _GEMINI_HELPER is not None:
        return _GEMINI_HELPER
    import importlib.util
    import sys

    api_dir = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api"))
    if api_dir not in sys.path:
        sys.path.insert(0, api_dir)
    spec = importlib.util.spec_from_file_location("vispr_gemini_api", os.path.join(api_dir, "gemini.py"))
    if spec is None or spec.loader is None:
        raise RuntimeError("gemini helper unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _GEMINI_HELPER = module
    return module


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _cors(self):
        origin = (self.headers.get("Origin") or "").strip()
        if origin and _origin_allowed_server(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Auth-Token")
        self.send_header("Access-Control-Max-Age", "600")

    def do_OPTIONS(self):  # noqa: N802
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self):  # noqa: N802
        path = self.path.split("?")[0]
        if path == "/api/ping":
            self._json(200, {"ok": True})
            return
        if path == "/api/push/vapid-public-key":
            try:
                pub, _ = _ensure_vapid_keys()
                self._json(200, {"key": pub})
            except Exception as exc:
                self._json(500, {"error": str(exc)})
            return
        self._json(404, {"error": "not found"})

    def _json(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):  # noqa: N802
        path = self.path.split("?")[0]
        origin = (self.headers.get("Origin") or "").strip()
        if origin and not _origin_allowed_server(origin):
            self._json(403, {"error": "origin not allowed"})
            return
        ip = (self.client_address[0] if self.client_address else "unknown") or "unknown"
        if path in ("/api/resolve", "/api/resolve_v2", "/api/info", "/api/download", "/api/download_v2", "/api/search_v2"):
            if not _rate_limit(ip, path, 30 if 'download' not in path else 15, 60):
                self._json(429, {"error": "too many requests"})
                return
        if path.startswith('/api/push/'):
            if not _rate_limit(ip, path, 30, 60):
                self._json(429, {"error": "too many requests"})
                return

        # ── Push notification endpoints ─────────────────────────────────
        if path == "/api/push/register":
            if auth_configured() and not check_auth(self.headers):
                self._json(401, {"error": "unauthorized"})
                return
            self._handle_push_register()
            return
        if path == "/api/push/unregister":
            if auth_configured() and not check_auth(self.headers):
                self._json(401, {"error": "unauthorized"})
                return
            self._handle_push_unregister()
            return
        if path == "/api/push/notify":
            self._handle_push_notify()
            return

        # Gemini metadata (server-side key; no YTDLP auth)
        if path == "/api/gemini":
            if not _rate_limit(ip, path, 20, 60):
                self._json(429, {"error": "too many requests"})
                return
            self._handle_gemini()
            return

        # Constrained DJ planner + official YouTube search (same handlers as Vercel /api).
        if path == "/api/dj_plan":
            try:
                helper = _get_api_helper("dj_plan.py")
            except Exception:
                self._json(503, {"error": "DJ planner is unavailable on the server."})
                return
            self._handle_wsgi_api(helper, max_bytes=64 * 1024)
            return
        if path == "/api/youtube_search":
            try:
                helper = _get_api_helper("youtube_search.py")
            except Exception:
                self._json(503, {"error": "YouTube search is unavailable on the server."})
                return
            self._handle_wsgi_api(helper, max_bytes=4 * 1024)
            return
        if path == "/api/dj_discover":
            try:
                helper = _get_api_helper("dj_discover.py")
            except Exception:
                self._json(503, {"error": "Song discovery is unavailable on the server."})
                return
            self._handle_wsgi_api(helper, max_bytes=8 * 1024)
            return

        valid = ("/api/resolve", "/api/resolve_v2", "/api/info", "/api/download", "/api/download_v2", "/api/search_v2")
        if path not in valid:
            self._json(404, {"error": "not found"})
            return
        if not auth_configured():
            self._json(503, {"error": "server not configured"})
            return
        if not check_auth(self.headers):
            self._json(401, {"error": "unauthorized"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 32 * 1024:
                self._json(413, {"error": "request too large"})
                return
            raw = self.rfile.read(length) if length else b"{}"
            payload = json.loads(raw or b"{}")
            if not isinstance(payload, dict):
                raise ValueError("invalid payload")
        except Exception:  # noqa: BLE001
            self._json(400, {"error": "invalid json"})
            return

        # v2 search — search YouTube via API providers
        if path == "/api/search_v2":
            self._handle_search_v2(payload)
            return

        # v2 resolve — try API providers, fallback to yt-dlp
        if path == "/api/resolve_v2":
            status, obj = self._handle_resolve_v2(payload)
            self._json(status, obj)
            return

        if path.startswith("/api/resolve"):
            status, obj = handle_resolve(payload)
            self._json(status, obj)
            return

        if path.startswith("/api/info"):
            status, obj = handle_info(payload)
            self._json(status, obj)
            return

        # v2 download — try API providers, fallback to yt-dlp
        if path == "/api/download_v2":
            self._handle_download_v2(payload)
            return

        result, err = handle_download(payload)
        if err:
            status, obj = err
            self._json(status, obj)
            return
        _, data, ext, filename = result
        mime = "audio/mp4" if ext in ("m4a", "mp4") else "audio/webm" if ext in ("webm", "opus") else "audio/mpeg"
        try:
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", f'attachment; filename*=UTF-8\'\'{filename.encode("ascii", "ignore").decode() or "song." + ext}')
            self._cors()
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _handle_search_v2(self, payload):
        """Search YouTube via v2 API providers."""
        query = (payload.get("query") or "")
        query = query.strip()[:120] if isinstance(query, str) else ""
        limit = payload.get("limit", 10)
        if not query:
            self._json(400, {"error": "missing query"})
            return
        try:
            import sys as _sys
            _v2_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api", "v2")
            if _v2_dir not in _sys.path:
                _sys.path.insert(0, _v2_dir)
            from search import search_youtube
            results = search_youtube(query, limit=limit)
            items = [
                {
                    "id": r.id,
                    "title": r.title,
                    "url": r.url,
                    "uploader": r.uploader,
                    "duration": r.duration,
                    "thumbnail": r.thumbnail,
                }
                for r in results
            ]
            self._json(200, {"results": items})
        except Exception as exc:
            print(f"[v2] search failed: {type(exc).__name__}")
            self._json(502, {"error": "search failed"})

    def _handle_resolve_v2(self, payload):
        """Try v2 API providers, fall back to yt-dlp."""
        raw = (payload.get("url", "") or "").strip() if isinstance(payload, dict) else ""
        try:
            raw = _validate_public_url(raw, allowed_hosts={"youtube.com","youtu.be","youtube-nocookie.com","m.youtube.com","music.youtube.com","www.youtube.com"})
        except Exception:
            return 400, {"error": "invalid or unsupported url"}
        url = normalize_url(raw)
        if not url:
            return 400, {"error": "invalid or unsupported url"}
        # Try v2
        try:
            import sys as _sys
            _v2_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api", "v2")
            if _v2_dir not in _sys.path:
                _sys.path.insert(0, _v2_dir)
            from search import resolve_url
            results = resolve_url(url)
            if results:
                items = [
                    {
                        "id": r.id,
                        "title": r.title,
                        "webpage_url": r.url,
                        "uploader": r.uploader,
                        "duration": r.duration,
                        "thumbnail": r.thumbnail,
                        "playlist_title": None,
                    }
                    for r in results[:MAX_PLAYLIST]
                ]
                return 200, {"items": items}
        except Exception as exc:
            print(f"[v2] resolve provider failed: {exc}, falling back to yt-dlp")
        # Fallback
        return handle_resolve(payload)

    def _handle_download_v2(self, payload):
        """Try v2 API providers, fall back to yt-dlp."""
        raw = (payload.get("url", "") or "").strip() if isinstance(payload, dict) else ""
        fmt = payload.get("format", "mp3")
        fmt = fmt.strip().lower() if isinstance(fmt, str) else "mp3"
        if fmt not in {"mp3", "m4a", "mp4"}:
            fmt = "mp3"
        try:
            raw = _validate_public_url(raw, allowed_hosts={"youtube.com","youtu.be","youtube-nocookie.com","m.youtube.com","music.youtube.com","www.youtube.com"})
        except Exception:
            self._json(400, {"error": "invalid or unsupported url"})
            return
        url = normalize_url(raw)
        if not url:
            self._json(400, {"error": "invalid or unsupported url"})
            return
        # Try v2
        try:
            import sys as _sys
            _v2_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "api", "v2")
            if _v2_dir not in _sys.path:
                _sys.path.insert(0, _v2_dir)
            from download import download_audio
            data, ext, filename = download_audio(url, fmt=fmt)
            mime = "audio/mp4" if ext in ("m4a", "mp4") else "audio/webm" if ext in ("webm", "opus") else "audio/mpeg"
            try:
                self.send_response(200)
                self.send_header("Content-Type", mime)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Content-Disposition", f'attachment; filename*=UTF-8\'\'{filename.encode("ascii", "ignore").decode() or "song." + ext}')
                self._cors()
                self.end_headers()
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        except Exception as exc:
            print(f"[v2] download provider failed: {exc}, falling back to yt-dlp")
        # Fallback to v1
        result, err = handle_download(payload)
        if err:
            status, obj = err
            self._json(status, obj)
            return
        _, data, ext, filename = result
        mime = "audio/mp4" if ext in ("m4a", "mp4") else "audio/webm" if ext in ("webm", "opus") else "audio/mpeg"
        try:
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Disposition", f'attachment; filename*=UTF-8\'\'{filename.encode("ascii", "ignore").decode() or "song." + ext}')
            self._cors()
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    # ── Push notification handlers ────────────────────────────────────

    def _handle_push_register(self):
        """Store an FCM token or Web Push subscription."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 16 * 1024:
                self._json(413, {"error": "request too large"})
                return
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._json(400, {"error": "invalid json"})
            return
        token = (payload.get("token") or "").strip()
        subscription = payload.get("subscription")
        if subscription and isinstance(subscription, dict) and subscription.get("endpoint"):
            # Web Push subscription
            endpoint = _public_push_endpoint(subscription.get("endpoint"))
            if not endpoint:
                self._json(400, {"error": "invalid or unsafe push endpoint"})
                return
            subscription = dict(subscription)
            subscription["endpoint"] = endpoint
            tokens = _load_tokens()
            endpoints = [t.get("endpoint") if isinstance(t, dict) else None for t in tokens]
            if subscription["endpoint"] not in endpoints:
                tokens.append(subscription)
                _save_tokens(tokens)
                print(f"[push] Registered web-push subscription ({len(tokens)} total)")
            self._json(200, {"ok": True, "count": len(tokens)})
        elif token:
            tokens = _load_tokens()
            if token not in tokens:
                tokens.append(token)
                _save_tokens(tokens)
                print(f"[push] Registered token ({len(tokens)} total)")
            self._json(200, {"ok": True, "count": len(tokens)})
        else:
            self._json(400, {"error": "missing token or subscription"})

    def _handle_push_unregister(self):
        """Remove an FCM token or Web Push subscription."""
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 16 * 1024:
                self._json(413, {"error": "request too large"})
                return
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._json(400, {"error": "invalid json"})
            return
        token = (payload.get("token") or "").strip()
        endpoint = (payload.get("endpoint") or "").strip()
        if endpoint:
            validated_endpoint = _public_push_endpoint(endpoint)
            if not validated_endpoint:
                self._json(400, {"error": "invalid or unsafe push endpoint"})
                return
            endpoint = validated_endpoint
        tokens = _load_tokens()
        if endpoint:
            tokens = [t for t in tokens if not (isinstance(t, dict) and t.get("endpoint") == endpoint)]
        elif token:
            tokens = [t for t in tokens if t != token]
        _save_tokens(tokens)
        self._json(200, {"ok": True, "count": len(tokens)})


    def _handle_wsgi_api(self, module, *, max_bytes):
        """Dispatch a request to a WSGI-style api/*.py module (local dev parity)."""
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
        except ValueError:
            length = 0
        if length < 0 or length > max_bytes:
            self._json(413, {"error": "request too large"})
            return
        raw = self.rfile.read(length) if length else b""
        captured = {}

        def start_response(status, headers, exc_info=None):  # noqa: ARG001
            captured["status"] = int(str(status).split(" ", 1)[0])
            captured["headers"] = list(headers)

        environ = {
            "REQUEST_METHOD": self.command,
            "PATH_INFO": self.path.split("?")[0],
            "CONTENT_TYPE": self.headers.get("Content-Type", ""),
            "CONTENT_LENGTH": str(len(raw)),
            "HTTP_ORIGIN": (self.headers.get("Origin") or "").strip(),
            "REMOTE_ADDR": self.client_address[0] if self.client_address else "unknown",
            "wsgi.input": io.BytesIO(raw),
        }
        try:
            body = b"".join(module.app(environ, start_response))
        except Exception:
            self._json(500, {"error": "internal server error"})
            return
        self.send_response(captured.get("status", 500))
        has_length = False
        for key, value in captured.get("headers", []):
            if key.lower() == "content-length":
                has_length = True
            self.send_header(key, value)
        if not has_length:
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _handle_gemini(self):
        """Proxy bounded metadata requests to the shared Gemini helper."""
        try:
            helper = _get_gemini_helper()
        except Exception:
            self._json(503, {"error": "AI metadata service is unavailable on the server."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 8 * 1024:
                self._json(413, {"error": "request too large"})
                return
            raw = self.rfile.read(length) if length else b"{}"
            payload = json.loads(raw or b"{}")
            if not isinstance(payload, dict):
                raise ValueError("invalid payload")
        except Exception:
            self._json(400, {"error": "invalid json"})
            return
        title = helper._clean_text(payload.get("title"), 300)
        if not title:
            self._json(400, {"error": "missing title"})
            return
        uploader = helper._clean_text(payload.get("uploader"), 200)
        description = helper._clean_text(payload.get("description"), 1500)
        tags = helper._clean_tags(payload.get("tags"))
        status, obj = helper._call_gemini(title, uploader, description, tags)
        self._json(status, obj)

    def _handle_push_notify(self):
        """Send a push notification to all registered devices."""
        if not auth_configured():
            self._json(503, {"error": "server not configured"})
            return
        if not check_auth(self.headers):
            self._json(401, {"error": "unauthorized"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 8 * 1024:
                self._json(413, {"error": "request too large"})
                return
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:
            self._json(400, {"error": "invalid json"})
            return
        title = payload.get("title") or "Vispr"
        body = payload.get("body") or "Check your music library."
        url = payload.get("url") or "/"
        count = _send_fcm_push(title, body, url)
        self._json(200, {"ok": True, "sent": count})

    def log_message(self, fmt, *args):  # noqa: A003
        print("[ytdlp-server]", fmt % args)


if __name__ == "__main__":
    print(f"yt-dlp bridge listening on :{PORT}" + (" (auth enabled)" if SECRET else ""))
    # Attempt Firebase init on startup (non-blocking)
    _init_firebase()
    # Send "server is back online" push to all registered devices
    def _startup_push():
        import time as _time
        _time.sleep(3)  # let server bind first
        count = _send_fcm_push("Server is back online", "Your music server is ready. Open the app to resume downloads.")
        if count:
            print(f"[push] Startup notification sent to {count} device(s)")
    threading.Thread(target=_startup_push, daemon=True).start()
    host = os.environ.get("HOST", "127.0.0.1").strip() or "127.0.0.1"
    ThreadingHTTPServer((host, PORT), Handler).serve_forever()
