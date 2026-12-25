# Vispr — Liquid Glass Music PWA

A fully offline-capable Progressive Web App (React + TypeScript + Vite) with an Apple Music–inspired Liquid Glass interface that turns your own music files into a beautiful streaming-style experience on phones **and** desktops — with AI-assisted metadata and YouTube imports.

| Listen Now | Song Actions | AI Metadata |
|---|---|---|
| ![Listen Now](docs/screenshots/01-listen-now.png) | ![Song actions](docs/screenshots/03-song-actions.png) | ![AI analysis](docs/screenshots/10-ai-analysis.png) |

## ⚠️ Personal & Educational Use Only

> **This project is for personal and educational use only.**
>
> - Songs and other audio content streamed or downloaded via services like YouTube are **protected by copyright** and belong to their respective owners (artists, labels, publishers).
> - This tool does **not** grant you any rights to copy, redistribute, share, sell, or publicly play copyrighted material.
> - Downloading content from YouTube may violate [YouTube's Terms of Service](https://www.youtube.com/static?template=terms) and local copyright laws, depending on your jurisdiction.
> - Use it only for content you own, content that is public domain / Creative-Commons licensed, or for learning how the app is built.
> - The authors of this repository assume **no liability** for misuse. You are solely responsible for how you use this software.
>
> **No commercial use. No redistribution of downloaded media. Support artists by streaming or purchasing through official channels.**

## Features

### Core Experience
- **Liquid Glass UI** — Apple Music–style Listen Now / Browse / Library / Search with translucent blurred surfaces over an ambient color field, springy press feedback everywhere, glass sheets & cards; switches to a macOS-style sidebar + player bar on desktop.
- **Your files, your library** — connect your phone's `Music` folder once via the native folder picker (File System Access API). The connection persists across sessions. Individual file picking is also supported as a fallback.
- **Fully responsive** — optimized layouts for phones (375px–430px), tablets, and desktops.
- **Offline artwork** — all cover art is stored as data URLs in IndexedDB, so thumbnails and banners appear fully offline.
- **Persistence** — library index, playlists, queue, playback history, play counts, shuffle/repeat/crossfade/volume all survive app restarts. Resumes where you left off.
- **Installable PWA** — service worker precache, offline shell, install banner (native prompt on Android, "Add to Home Screen" instructions on iOS).

### Playback
- **Crossfade** — optional toggle in Now Playing; the next track fades in as the current one fades out (no silence gap).
- **Lock-screen media controls** — MediaSession integration with artwork, play/pause/next/previous/seek and position scrubber on the Android notification & lock screen.
- **Queue management** — Play Next / Play Last from any track's ⋯ menu, drag-to-reorder Up Next, remove items.
- **Shuffle & Repeat** — shuffle toggle and repeat off/all/one from Now Playing.
- **Keyboard shortcuts** (desktop) — see [Shortcuts](#keyboard-shortcuts).

### YouTube Imports & AI Metadata
- **Paste any YouTube video or playlist URL** — audio is downloaded server-side (yt-dlp bridge), tagged (title/artist/album + embedded cover art) via mutagen, deduplicated, and stored offline. Radio-mix links (`list=RD…`) import as a single song.
- **AI metadata analysis (Gemini)** — during import, each song is analyzed by Gemini: genre, era, mood, language, album, featured artists, mashup/remix detection. Suggestions appear as an "AI found metadata" card you can apply with one tap — or the wizard just asks you to confirm each field.
- **AI Rescan** — any song's ⋯ menu → **Rescan Metadata** re-fetches its metadata via AI (useful for old imports with wrong tags).
- **Manual Song mode** — paste a YouTube URL and type the metadata yourself (AI auto-fills blanks if configured). No backend server needed.
- **Smart review wizard** — review/edit every song before it downloads; bulk answers (album/genre/artist) propagate to the whole playlist.
- **Download queue that survives an offline server** — the download backend runs on a tunnel that can drop at any time (sleeping laptop, restarted machine), so the app treats it as optional:
  - **Search keeps working while the server is down** — search goes through the deployment's own API plus an in-memory/IndexedDB cache, never the tunnel.
  - **Songs queue up anyway** — each pending track (URL + metadata) is persisted locally in IndexedDB, so nothing is lost if you close the app or restart your device.
  - **Server-up notification** — when the backend becomes reachable again you get a push notification: *"Server is back online — open the app to resume downloading your music."* (Works while the app is closed; requires **Enable Notifications** in Settings → Import, iOS 16.4+.)
  - **One tap to resume** — open the app → **Library → Downloads** → **Start Downloads**. As a safety net, while that page is open the app health-checks the server every 10 seconds and auto-starts the queue the moment it comes back.
  - The queue (pending / failed / completed, with a progress bar) is visible under **Library → Downloads**.
- **Save downloads to a folder** (optional) — every imported song is also written to a folder you pick on your device (File System Access API).

### Library Management
- **Library insights** — songs/artists/albums/playlists counts + offline storage usage; delete any track from its ⋯ menu.
- **Multi-select** — ⋯ → Select on a track, then batch-play, batch-favourite, batch-add-to-playlist, or batch-delete.
- **Supported formats** — `.mp3` `.m4a` `.mp4` `.aac` `.flac` `.wav` `.ogg` `.opus` `.webm`. Metadata is read from embedded ID3v2, MP4/iTunes and FLAC Vorbis tags; falls back to parsing `Song - Artist.mp3`-style filenames.
- **Full metadata editor** — title, multiple artists, album, year/era, two genre slots, song type (Lofi/Remix/Mashup/…), mood, language, free-form tags, and cover art (from photos or a YouTube URL).

### Smart Features
- **NLP-powered recommender** — "Made For You" (Favorites Mix), Top Picks, and Discovery Mix run a TensorFlow.js **Universal Sentence Encoder** model fully on-device: every track's title/artists/album/genres/mood/tags are embedded into a semantic vector, and songs are ranked by **cosine similarity to the centroid of your favourites**, blended with play-count artist/genre/era affinity, playlist co-occurrence, recency penalties, and a small exploration bonus. If the model can't load, it falls back to the heuristic ranking. The recommender runs entirely on-device and never uploads your library or listening history to any AI service. (Separate, optional anonymous analytics can be switched off in **Settings → Privacy** — see [Analytics & privacy](#analytics--privacy-optional).)
- **Mix refresh cadence** — mixes are recomputed automatically **every time you open the app** (each Listen Now session), re-ranked against your latest plays and favourites — there is no fixed weekly timer; the "updated weekly" subtitle is Apple-Music-style copy.
- **Mood & Genre chips** — horizontal filters on Listen Now backed by a **mood-matching engine** that scores each track's mood/genre tags (mood tags are themselves AI-assigned by Gemini at import time) against the chip's mood — Chill, Focus, Workout, Party, Commute, Sleep, and more.
- **Stations for You** — a personal shuffle station plus genre stations (Bollywood, Rock, Chill, Party) matched via the built-in keyword classifier + the same mood-matching engine (no network needed).
- **Recently Played / Jump Back In / Recently Added** — artwork-forward sections on Listen Now.
- **Year/Era metadata** — era badges (2020s, 2010s, 90s…) everywhere; year is editable.

### Organization
- **Playlists** — create from anywhere; add songs via ⋯ menu or batch select.
- **Album / Artist detail pages** — with Play, Shuffle, and Share.
- **Mix detail pages** — smart mixes (Made For You, Top Picks, Stations) open in a dedicated play view.

### Sharing
- **Share songs, playlists, albums, artists, and mixes** — ⋯ menu or Share buttons; uses `navigator.share()` on phones (sends audio via AirDrop/etc.), falls back to a `.vispr.json` file on desktop.
- **Paste Share (text)** — shares also compress into a copy-pasteable text blob — paste it in any chat; the receiver taps **Paste Share** to import, no file needed.
- **Conflict detection** — incoming shares are matched against your library: exact matches, conflicts (same song, different metadata), and new tracks — keep yours or accept theirs, individually or all at once.
- **Playlist merge** — receiving a playlist share auto-creates or merges into an existing playlist of the same name.
- **Share Library** — one tap on the Songs page exports your whole library for another device.
- **Private by design** — share payloads are built entirely on your device. They're compressed locally (LZ-string) and handed straight to your system share sheet or clipboard — nothing is uploaded to any server of ours, and no share data passes through the backend. The recipient receives exactly what you chose to share (the tracks and metadata you included) and nothing else from your library. Any network hop from that point on — AirDrop, WhatsApp, iMessage, an HTTPS link — is encrypted by the channel you picked.

### Analytics & privacy (optional)
- **Whole-app product analytics** — anonymous events cover listening (plays, skips, completes, pause/resume, seek, listen time, plus top tracks/artists in the daily digest), playback (queue add/remove/reorder/clear, shuffle, repeat, crossfade), library & imports (folder sync, files, YouTube/yt-dlp, Audius, JioSaavn, backups, metadata edits, favourites, playlist/album changes, deletes), AI DJ (generation, refinement, filters, session start, curated sets, hook/full mode, shuffle/reorder), search queries and result counts, sharing, tunnel/backend status, settings changes, and client errors. Each event carries a random anonymous install ID, a session ID, app version/platform, an optional device label, and relevant track metadata where applicable.
- **What stays private** — no account, name, email, ad SDK, or audio/file upload. API keys and shared secrets are never included in events (token settings only record whether a token is set, and server URLs only log the hostname). Events go same-origin through `/ingest` (PostHog Cloud) and `/api/notify` (Telegram digest); the Telegram bot token stays server-side only.
- **Offline-safe** — events queue in `localStorage` (bounded, 24h TTL) and retry with backoff when online; playback, imports, and DJ generation never wait on analytics. If `VITE_POSTHOG_KEY` is unset, analytics is a silent no-op (no events, local ledger or digest).
- **Opt out** — **Settings → Privacy**: toggle *Anonymous analytics & daily digest* off to stop all events/digest and delete anything queued; optionally set a device label (e.g. "Rishabh's phone") so events and the digest identify the device. Clearing site data resets the install ID and local ledger.
- **Daily Telegram digest** — once per local day the app sends the previous day's local listening ledger (plays, listen time, unique tracks/artists, top 5 tracks/artists, sources, device label) from whichever install has activity; `/api/notify` formats a plain-text message (no HTML parsing, bounded length) and posts it to the owner's Telegram chat.

### Insights & Recap
- **Listening Stats** — top songs/artists/albums, play counts, listening time.
- **Monthly Recap** — a monthly recap card of your listening.
- **Wrapped** — your year-in-review card, shareable as an image ("Share Your Year").

### Design
- **No rectangular card backgrounds** — transparent cards, only a subtle hover shadow for depth.
- **Smooth press interactions** — cards scale on press (0.96–0.98) with no sticky active states.
- **Play overlay on hold** — album cards reveal a play button on press/hold.

## How to use (quick)

1. **Install** — see [Install on your phone](#install-on-your-phone) below (iOS needs the manual Add to Home Screen steps; Android gets a one-tap prompt).
2. **Add music**
   - *Your files*: **Library → Connect Music Folder** (or **Choose Files**).
   - *From YouTube*: **Library → Songs → paste URL → Add**. Pick Auto Download (with review wizard) or Manual Song. AI suggests the metadata — tap the suggestion or confirm each field.
   - *From a friend*: tap **Paste Share** and paste the share text they sent you (or **Receive Share** for a `.vispr.json` file).
3. **Backend for YouTube imports** — the app follows the shared server published in `tunnel.txt` automatically, or run your own: double-click `start-server.bat`, paste the printed URL into **Settings → Import**. Full guide: [MULTI-USER-SETUP.txt](MULTI-USER-SETUP.txt).
4. **Notifications & resuming an offline queue** — Settings → Import → **Enable Notifications**. You can search YouTube and queue songs even while the download backend is offline; when the server comes back you get a *"Server is back online"* notification — just open the app and tap **Start Downloads** in **Library → Downloads** (or let that page's 10-second health check start it for you).
5. **Backup & Recap** — Settings → Backup: Export/Import your library, view Stats / Monthly Recap / Wrapped.

More screenshots: [`docs/screenshots/`](docs/screenshots) (`02` library, `04` now playing, `05` queue, `06` server settings, `07` backup, `08` paste share, `09` incoming share).

## Install on your phone

Vispr is a PWA — once installed it gets its own home-screen icon, opens full-screen (no browser bar), and works offline. **Important: on iPhone/iPad you must use Safari** — the Share sheet with "Add to Home Screen" only exists there (Chrome on iOS won't offer it).

### iPhone / iPad (Safari) — step by step

1. Open the deployed Vispr URL **in Safari** (tap the link in Messages/WhatsApp/etc., or paste it into Safari's address bar).
2. Tap the **Share** button — the square with an upward arrow at the bottom-center of the screen.
3. In the share sheet, scroll down and tap **Add to Home Screen** (icon: a `+` in a square).
4. The name defaults to the site title — rename it to **Vispr** if you like — then tap **Add** (top-right).
5. Done. The Vispr icon is now on your home screen; it opens full-screen like a regular app, remembers your library, and keeps playing offline.

> Notifications (Settings → Import → **Enable Notifications**, to get pinged when the download backend comes back) require **iOS 16.4 or newer**. Everything else works on earlier iOS versions.

### Android (Chrome) — automatic

Just open the URL in Chrome — an **Install app** prompt appears, or use Chrome's ⋮ menu → **Install app / Add to Home screen**. Desktop Chrome/Edge offer the same via the install icon in the address bar.

## Run locally

```bash
npm install
npm run dev        # dev server
npm run build      # production build -> dist/
npm run preview    # serve the production build
```

> Note: folder access requires a secure context — use `localhost` or HTTPS (the PWA plugin handles this in production automatically on Vercel).

To regenerate the docs screenshots (needs `npm run dev` running in another terminal):

```bash
node scripts/gen-docs-shots.mjs
```

## Deploy: GitHub → Vercel

1. Push this repo to GitHub.
2. On [vercel.com](https://vercel.com): **Add New → Project → Import** the repo.
3. Framework preset **Vite** is auto-detected. Build command `npm run build`, output dir `dist`. Click **Deploy**.
4. Open the deployed URL on your phone — on iPhone use **Safari** and follow [Install on your phone](#install-on-your-phone); on Android Chrome just accept the install prompt.

### Environment variables (Vercel → Settings → Environment Variables)

| Variable | Purpose |
|---|---|
| `GEMINI_LLM_API_KEY` | Google AI Studio key — enables AI metadata analysis during imports and **Rescan Metadata**. Without it, the wizard works but skips AI suggestions. |
| `RAPIDAPI_KEY` | RapidAPI key for the v2 search/download providers (faster, avoids some YouTube bot-checks). Optional. |
| `YTDLP_SECRET` | Require clients to send a matching `x-auth-token` on yt-dlp endpoints (enter it in app settings). |
| `ALLOWED_ORIGINS` | Comma-separated CORS allowlist for API endpoints. Local dev origins allowed by default. |
| `VITE_POSTHOG_KEY` | PostHog Cloud project API key (public client token, `phc_…`) — enables anonymous product analytics. Leave unset to disable sending; the app stays fully functional. Inlined at build time, so redeploy after changing it. |
| `VITE_POSTHOG_HOST` | Optional PostHog ingestion host for the local Vite `/ingest` proxy (default `https://us.i.posthog.com`). Production uses the `/ingest` rewrite in `vercel.json`. |
| `TELEGRAM_BOT_TOKEN` | **Server-side only.** Telegram bot token used by `/api/notify` for the daily listening digest. Never prefix with `VITE_` or commit it. |
| `TELEGRAM_CHAT_ID` | **Server-side only.** Telegram chat ID that receives the daily listening digest. |
| `HOST` / `PORT` / `LOAD_DOTENV` | `server/app.py` local options. Default host is `127.0.0.1`; set `LOAD_DOTENV=1` only for local dev env loading. |
| `YTDLP_COOKIES` | Netscape-format cookies.txt content — helps when YouTube shows "confirm you're not a bot" for datacenter IPs. |

#### Analytics & daily digest setup (owner)

1. **PostHog Cloud** — create a project, copy its **Project API Key** (`phc_…`, a public client token), and add `VITE_POSTHOG_KEY` to Vercel env (Production + Preview), then redeploy (Vite inlines it at build time). The client posts batches to same-origin `/ingest/batch/`; `vercel.json` rewrites `/ingest/:path*` → `https://us.i.posthog.com/:path*` (edit that rewrite if your PostHog project is in the EU region). Build dashboards/insights in PostHog from the events listed under [Analytics & privacy](#analytics--privacy-optional).
2. **Telegram** — reuse the owner bot described under [Shared tunnel → Telegram alert](#shared-tunnel-watcher-url-sync--telegram-alerts-owner-only): set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in Vercel env (server-side only — **never** use a `VITE_` prefix or commit them). `/api/notify` returns `503` until both are set.
3. **Custom production domain** — Vercel deployment URLs are allowed automatically by `api/_security.py`. If the app is served from a custom domain, add `https://your-domain.example` to `ALLOWED_ORIGINS` so `/api/notify` accepts its same-origin posts.
4. **Verify** — open the app and check DevTools → Network for `POST /ingest/batch/` → `200` and Events in PostHog. The daily digest arrives in Telegram once a previous local day has plays (sent on the next app open/visibility/30-min foreground check).
5. **Local dev** — Vite proxies `/ingest` to `VITE_POSTHOG_HOST` and `/api` to `http://127.0.0.1:8080`. Listening ledger/digest still work client-side; if `/api/notify` is unreachable the digest stays queued and retries later without blocking anything.

> The repo also ships Python serverless functions (`/api/resolve`, `/api/download`, …) that run yt-dlp **on Vercel itself**, so one deployment contains the whole app — frontend + extraction API. Caveats: Vercel caps buffered responses (~4.5 MB) and execution time (~60s on Hobby), and datacenter IPs get bot-checked often — the self-hosted bridge (below) is the reliable path for real use.

## Self-hosted backend (multi-user)

Nobody is tied to one machine: every user can run their own yt-dlp bridge + Cloudflare quick tunnel by double-clicking `start-server.bat`, then pasting the URL into the app's **Settings → Import**. The app health-checks the server and falls back to the shared URL in `tunnel.txt` when no personal server is set. Full 5-minute guide: [MULTI-USER-SETUP.txt](MULTI-USER-SETUP.txt) (includes a shared Docker backend option).

### Shared tunnel: watcher, URL sync & Telegram alerts (owner only)

Quick-tunnel URLs (`*.trycloudflare.com`) change every time cloudflared restarts, so the repo ships a self-healing loop that keeps the published URL in `tunnel.txt` accurate. This is only for whoever hosts the **shared** backend — friends running their own server never touch it.

**1. The watcher** (`start-watcher.bat` → `watch-tunnel.ps1`, also started by `start-server-saver.bat`) loops every 30 seconds and:

- restarts the Python backend if `http://localhost:8080/api/ping` stops answering
- reads the **live** hostname from cloudflared's local metrics API (`http://127.0.0.1:20241/quicktunnel`) instead of scraping logs — cloudflared can rotate its URL without the process ever restarting
- health-checks the public URL and distinguishes *"DNS not propagated yet"* (normal for fresh quick tunnels, can take minutes) from a real edge/HTTP failure
- holds a newly acquired hostname until it actually answers end-to-end, publishing only once verified; it recycles cloudflared for a fresh hostname only if the candidate stays unreachable for 10+ minutes
- always launches cloudflared with `--protocol http2` (QUIC drops were silently killing tunnels)
- writes the verified URL to `tunnel.txt` **without a UTF-8 BOM** (a BOM corrupts the app's `new URL()` parse), then commits and pushes — GitHub raw acts as a tiny free config CDN

**2. Clients follow automatically** (`src/lib/tunnelSync.ts`) — every 10 seconds, and again whenever the tab becomes visible, the app fetches `tunnel.txt` from `raw.githubusercontent.com`, health-checks its current tunnel, and when the published URL changed (or the current one died) switches over and toasts *"Backend tunnel updated"*. Manual / self-hosted URLs are never overwritten.

**3. Telegram alert (optional, owner-only)** — `telegram-notify.cjs` sends you a message whenever the tunnel moves: *"Vispr backend moved (tunnel restarted): … The app updates automatically."* So even if you're not watching the watcher window, you always know the new URL. Setup (one time):

1. In Telegram, message `@BotFather` → `/newbot` → copy the HTTP API token.
2. Message your new bot anything (so it knows your chat).
3. Copy the template: `cp tunnel-config.example.json tunnel-config.json` (the real file is gitignored — never commit it), paste your token, set `"enabled": true`.
4. `node telegram-notify.cjs test` — auto-detects your chat id and writes it into `tunnel-config.json`.
5. The watcher calls it automatically on every URL change (`tunnel-config.json` → `telegram.enabled` / `botToken` / `chatId`). End users don't need any of this — they never see or touch `tunnel.txt`.

### Recommended folder structure for best album grouping

```
Music/
  Lata Mangeshkar/
    Golden Era Hits/
      01 - Aayega Aanewala.mp3
      02 - ...
  Kishore Kumar/
    Superhits/
      ...
```

Files named `Song - Artist.mp3` or plain titles also work — tags always win when present.

### Building a Bollywood library (legal free sources)

| Source | What you get |
|---|---|
| [archive.org](https://archive.org/search?query=hindi+film+songs) | Huge collections of pre-1970s Hindi film songs (many public domain). Download MP3s directly — direct file URLs can be pasted straight into **Import from Link**. |
| [Jamendo](https://www.jamendo.com) | Free Creative-Commons music, including Bollywood-inspired artists. |
| [Free Music Archive](https://freemusicarchive.org) | CC-licensed tracks searchable by genre (`soundtrack`, `world`). |
| Your own CDs/cassettes → MP3 | Ripping music you own for personal use is the cleanliest way to get modern soundtracks. |

## Keyboard shortcuts (desktop)

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `←` / `→` | Seek −10s / +10s (`Ctrl`/`⌘` + `←`/`→`: previous / next track) |
| `↑` / `↓` | Volume |
| `N` / `P` | Next / previous track |
| `S` / `R` | Shuffle / cycle repeat |
| `M` / `Q` | Open Now Playing / Queue |
| `F` | Favourite current (or selected) song |
| `/` | Jump to Search |
| `Esc` | Close Now Playing / Queue / menu |

## Tech notes

- **State**: Zustand (+persist). Storage: IndexedDB via `idb-keyval` (file handles and picked file blobs live there, so they survive restarts).
- **Metadata parsing**: hand-rolled and dependency-free (ID3v2.2/2.3/2.4, MP4 `ilst` atoms incl. `covr`, FLAC Vorbis comments + pictures). Duration from TLEN (MP3), `©dur` (MP4), DURATION (FLAC).
- **AI enrichment (optional, server-side)**: browser calls `/api/gemini`; server calls Gemini using a server-side key and returns bounded JSON. Missing key/timeouts/rate limits/malformed output fail safely.
- **Playback analysis (local)**: bounded Web Audio decode detects silence gaps and estimates an experimental hook window. No audio upload, no LLM audio claims; falls back to Full track.
- **Classifier**: keyword-based genre classification (Bollywood, Rock, Pop, Classical, …) with era inference from year. Used for stations and recommendations.
- **Recommendations / AI DJ**: fast local heuristic first; optional TF.js semantic refinement runs in background and never blocks playback. DJ reasons are grounded in local metadata/tags.
- **Sharing**: LZ-compressed share payloads (text or `.vispr.json` file) with conflict detection/resolution. Audio transferred directly via Web Share API.
- **Analytics**: same-origin PostHog ingestion (production rewrite / Vite proxy for `/ingest`), bounded `localStorage` queue + per-day local listening ledger, and the Telegram daily digest via `api/notify.py`; opt-out + optional device label in **Settings → Privacy**.
- **Backend**: `server/app.py` — threaded Python bridge around yt-dlp (+ optional RapidAPI v2 providers, mutagen tagging, web push). Exposed via Cloudflare quick tunnels; Vercel serverless mirrors exist for zero-infra demos.
- **Tunnel reliability**: `watch-tunnel.ps1` self-healing loop (backend + cloudflared + BOM-free `tunnel.txt` publish), `tunnelSync.ts` client-side URL polling, optional owner alerts via `telegram-notify.cjs` — see [Shared tunnel](#shared-tunnel-watcher-url-sync--telegram-alerts-owner-only).
- **PWA**: `vite-plugin-pwa` (Workbox generateSW, auto-update, precached app shell). Share target configured for Android/Chrome.
- **Service-worker freshness**: `vercel.json` pins `sw.js` to `Cache-Control: max-age=0, must-revalidate`, so Workbox picks up new precache manifests immediately instead of serving a stale worker.
- **Icons & screenshots**: `npm run icons` regenerates the PWA icon set with `sharp` (`scripts/gen-icons.mjs`); docs screenshots are captured headlessly with Playwright (`scripts/gen-docs-shots.mjs`).
