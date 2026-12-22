"""Shared yt-dlp logic for Vercel Python serverless functions (/api/resolve, /api/download)."""

import hmac
import json
import os
import re
import tempfile
import urllib.request
from urllib.parse import urlsplit

from yt_dlp import YoutubeDL

SECRET = os.environ.get("YTDLP_SECRET", "").strip()
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
MAX_BODY_BYTES = 16 * 1024
MAX_URL_LEN = 2048


def clean_err(msg):
    return ANSI_RE.sub("", msg)

# Prefer smaller streams (~<=130 kbps): Vercel serverless functions buffer responses
# and cap them around 4.5 MB, so full-quality audio would fail for many tracks.
AUDIO_FORMAT = os.environ.get(
    "YTDLP_AUDIO_FORMAT",
    "bestaudio[ext=m4a][abr<=130]/bestaudio[ext=m4a]/bestaudio[acodec!=none]/best",
)
MAX_PLAYLIST = 300
# Player clients tried in order (after the default) when YouTube bot-checks us.
# tv / web_safari are currently the least-challenged clients on datacenter IPs;
# visionos (JS-less, no PO token needed) is already tried by yt-dlp's default.
FALLBACK_CLIENTS = [
    c.strip()
    for c in os.environ.get("YTDLP_PLAYER_CLIENT", "tv,web_safari,mweb,android_vr").split(",")
    if c.strip()
]
# Optional anti-bot-check credentials:
#   YTDLP_PO_TOKEN      comma-separated "CLIENT.CONTEXT+TOKEN" entries (e.g. "mweb.gvs+abc123")
#   YTDLP_VISITOR_DATA  visitor_data value captured from a logged-in browser session

DEFAULT_ALLOWED_ORIGINS = {
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://127.0.0.1:4173",
    "http://localhost:8080",
    "http://127.0.0.1:8080",
}


def _allowed_origins():
    raw = os.environ.get("ALLOWED_ORIGINS", "").strip()
    configured = {x.strip() for x in raw.split(",") if x.strip()} if raw else set()
    vercel_url = os.environ.get("VERCEL_URL", "").strip()
    if vercel_url:
        configured.add(f"https://{vercel_url}")
    return DEFAULT_ALLOWED_ORIGINS | configured


def cors_headers_for(environ):
    origin = (environ.get("HTTP_ORIGIN") or "").strip()
    headers = [
        ("Access-Control-Allow-Methods", "POST, OPTIONS"),
        ("Access-Control-Allow-Headers", "Content-Type, X-Auth-Token"),
        ("Access-Control-Max-Age", "600"),
        ("Vary", "Origin"),
    ]
    if origin and origin in _allowed_origins():
        headers.insert(0, ("Access-Control-Allow-Origin", origin))
    return headers


def origin_allowed(environ):
    origin = (environ.get("HTTP_ORIGIN") or "").strip()
    if not origin:
        return True
    return origin in _allowed_origins()


def _cookie_opts():
    """Cookie sources: YTDLP_COOKIES (content), YTDLP_COOKIES_FILE (path), YTDLP_COOKIES_FROM_BROWSER (e.g. chrome)."""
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


def _log_config():
    """One-time diagnostic so deployments can be verified from function logs."""
    parts = []
    raw = os.environ.get("YTDLP_COOKIES", "").strip()
    if raw:
        parts.append("YTDLP_COOKIES set")
    if os.environ.get("YTDLP_COOKIES_FILE"):
        parts.append("YTDLP_COOKIES_FILE set")
    if os.environ.get("YTDLP_COOKIES_FROM_BROWSER"):
        parts.append("YTDLP_COOKIES_FROM_BROWSER set")
    if _po_token_opts():
        parts.append("PO token/visitor_data set")
    if SECRET:
        parts.append("auth token required")
    print("[ytbridge] config:", "; ".join(parts) if parts else "no optional credentials configured")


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


_log_config()


def _opts_for(client, extra=None):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "ignoreconfig": True,
        "socket_timeout": 15,
        "retries": 1,
        "extractor_retries": 1,
    }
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
    """Run fn(client) trying the default then fallback player clients."""
    errors = []
    for client in [None] + FALLBACK_CLIENTS:
        try:
            return fn(client)
        except Exception as exc:  # noqa: BLE001
            msg = clean_err(str(exc))
            errors.append(f"[{client or 'default'}] {msg[:160]}")
            if (
                'Sign in to confirm' in msg
                or 'not a bot' in msg
                or 'playerscripts' in msg
                or 'needs to be reloaded' in msg
                or 'Requested format' in msg
                or 'DRM protected' in msg
            ):
                continue  # worth retrying with another client
            raise
    raise RuntimeError("upstream provider could not process this URL")


def response(status, body=b"", obj=None, extra_headers=None, environ=None):
    """Build a WSGI (status, headers, body) tuple."""
    ctype = "application/json; charset=utf-8" if obj is not None else "application/octet-stream"
    if obj is not None:
        body = json.dumps(obj, separators=(",", ":")).encode()
    cors = cors_headers_for(environ or {})
    headers = list(cors) + [
        ("Content-Type", ctype),
        ("Content-Length", str(len(body))),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
    ]
    if extra_headers:
        headers += extra_headers
    return str(status), headers, body


def read_json(environ):
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
    except Exception:
        return None
    if length < 0 or length > MAX_BODY_BYTES:
        return None
    try:
        raw = environ["wsgi.input"].read(length) if length else b"{}"
    except Exception:
        return None
    if not raw:
        return {}
    try:
        data = json.loads(raw.decode("utf-8"))
    except Exception:
        return None
    return data if isinstance(data, dict) else None


def auth_configured():
    return bool(SECRET)


def authorized(environ):
    if not SECRET:
        return False
    token = (environ.get("HTTP_X_AUTH_TOKEN", "") or "").strip()
    if not token:
        return False
    return hmac.compare_digest(token, SECRET)


def _is_safe_public_host(hostname: str) -> bool:
    host = (hostname or "").lower().strip(".")
    if not host or host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False
    # Only allow YouTube-like hosts for this bridge.
    allowed = (
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
        "youtu.be", "www.youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com",
    )
    return host in allowed or host.endswith(".youtube.com")


def validate_media_url(url: str) -> str | None:
    raw = (url or "").strip()
    if not raw or len(raw) > MAX_URL_LEN:
        return None
    try:
        parts = urlsplit(raw)
    except Exception:
        return None
    if parts.scheme not in ("http", "https"):
        return None
    if parts.username or parts.password:
        return None
    if parts.port and parts.port not in (80, 443):
        return None
    if not _is_safe_public_host(parts.hostname or ""):
        return None
    return raw


def normalize_url(url):
    """Radio/auto-generated mixes (list=RD...) expand endlessly; import them as a single video."""
    safe = validate_media_url(url)
    if not safe:
        return ""
    if "list=RD" in safe:
        m = re.search(r"[?&]v=([\w-]{11})", safe)
        if m:
            return f"https://www.youtube.com/watch?v={m.group(1)}"
    return safe


def _fetch_thumb(video_id):
    if not video_id or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        return None
    for name in ("maxresdefault.jpg", "hqdefault.jpg"):
        try:
            req = urllib.request.Request(
                f"https://i.ytimg.com/vi/{video_id}/{name}",
                headers={"User-Agent": "Mozilla/5.0"},
            )
            with urllib.request.urlopen(req, timeout=10) as r:
                ctype = (r.headers.get("Content-Type") or "").lower()
                if ctype and not ctype.startswith("image/"):
                    continue
                data = r.read(2 * 1024 * 1024 + 1)
            if data and len(data) <= 2 * 1024 * 1024:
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
            t["\xa9nam"] = [str(title)[:200]]
        if artist:
            t["\xa9ART"] = [str(artist)[:200]]
            t["aART"] = [str(artist)[:200]]
        if album:
            t["\xa9alb"] = [str(album)[:200]]
        cover = _fetch_thumb(info.get("id"))
        if cover:
            t["covr"] = [MP4Cover(cover, imageformat=MP4Cover.FORMAT_JPEG)]
        tags.save()
    except Exception:
        # Never fail the download because tagging failed.
        pass


def resolve_items(url):
    url = normalize_url(url)
    if not url:
        raise ValueError("invalid url")
    def attempt(client):
        opts = _opts_for(
            client,
            {"skip_download": True, "extract_flat": "in_playlist", "noplaylist": False},
        )
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if info is None:
            raise RuntimeError("yt-dlp returned nothing")
        return _info_to_items(info, url)

    return _run_with_fallback(attempt)


def _safe_text(value, max_len=300):
    if not isinstance(value, str):
        return None
    text = "".join(ch for ch in value if ch >= " " or ch in "\n\t").strip()
    return text[:max_len] if text else None


def _info_to_items(info, url):
    playlist_title = _safe_text(info.get("title"), 200) if info.get("_type") == "playlist" else None
    entries = info.get("entries") or [info]
    items = []
    for e in entries:
        if e is None:
            continue
        vid = e.get("id")
        if not isinstance(vid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", vid or ""):
            # Skip entries without a usable video id.
            webpage = e.get("webpage_url")
            vid_match = re.search(r"[?&]v=([\w-]{11})", webpage or "") if isinstance(webpage, str) else None
            vid = vid_match.group(1) if vid_match else None
        if not vid:
            continue
        thumbs = e.get("thumbnails") or []
        thumb = thumbs[-1].get("url") if thumbs and isinstance(thumbs[-1], dict) else None
        safe_thumb = thumb if isinstance(thumb, str) and validate_media_url(thumb) and "ytimg.com" in thumb else None
        duration = e.get("duration")
        safe_duration = float(duration) if isinstance(duration, (int, float)) and duration >= 0 else None
        items.append(
            {
                "id": vid,
                "title": _safe_text(e.get("title"), 200) or "Untitled",
                "webpage_url": f"https://www.youtube.com/watch?v={vid}",
                "uploader": _safe_text(e.get("uploader") or e.get("channel") or e.get("uploader_id"), 120),
                "duration": safe_duration,
                "thumbnail": safe_thumb,
                "playlist_title": playlist_title,
            }
        )
        if len(items) >= MAX_PLAYLIST:
            break
    return items


def download_audio(url):
    """Returns (data, ext, filename)."""
    url = normalize_url(url)
    if not url:
        raise ValueError("invalid url")
    tmpdir = tempfile.mkdtemp(prefix="ytdlp-")

    def attempt(client):
        extra = {
            "format": AUDIO_FORMAT,
            "outtmpl": os.path.join(tmpdir, "%(id)s.%(ext)s"),
            "noplaylist": True,
            "max_filesize": 200 * 1024 * 1024,
        }
        opts = _opts_for(client, extra)
        with YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
            data, ext, fname = _collect_downloaded(info, tmpdir)
            return data, ext, fname

    try:
        return _run_with_fallback(attempt)
    finally:
        try:
            for name in os.listdir(tmpdir):
                os.remove(os.path.join(tmpdir, name))
            os.rmdir(tmpdir)
        except OSError:
            pass


def _collect_downloaded(info, tmpdir):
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
    ext = os.path.splitext(filename)[1].lstrip(".").lower() or "m4a"
    if ext not in {"m4a", "mp4", "webm", "opus", "mp3", "ogg"}:
        ext = "m4a"
    if ext in ("m4a", "mp4"):
        _tag_m4a(filename, info)
    with open(filename, "rb") as fh:
        data = fh.read()
    if len(data) > 200 * 1024 * 1024:
        raise RuntimeError("file too large")
    base = "".join(c if c.isalnum() or c in " -_" else "_" for c in (info.get("title") or "song"))
    return data, ext, f"{base[:120]}.{ext}"