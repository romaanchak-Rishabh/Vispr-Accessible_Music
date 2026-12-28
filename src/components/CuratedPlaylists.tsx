import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useLibrary } from '../store/library';
import { useUI } from '../store/ui';
import { useSettings } from '../store/settings';
import { downloadAudioViaYtDlp } from '../lib/ytdlp';
import { blobToDataUrl } from '../lib/metadata';
import { Artwork } from './Artwork';
import type { Track } from '../types';
import * as db from '../lib/db';
import { CloseIcon, DownloadIcon, SparklesIcon } from './Icons';
import { requestGeminiMetadata, mapGeminiGenres, type GeminiMetadata } from '../lib/geminiMetadata';

type CuratedTrack = { id: string; title: string; artist: string; album?: string; youtubeId: string; durationSec?: number; entrySec?: number; exitSec?: number; playFull?: boolean; language?: string; genre?: string; };
type CuratedPlaylist = { id: string; title: string; description: string; mood?: string; accent?: string; tracks: CuratedTrack[] };
type Catalog = { version: number; updatedAt?: string; playlists: CuratedPlaylist[] };
const CATALOG_URL = '/catalog/curated-playlists.json';
const SEEN_CURATED_KEY = 'vispr:seen-curated-playlists:v1';

function notifyNewCuratedPlaylists(playlists: CuratedPlaylist[]): void {
  try {
    const ids = playlists.map((p) => p.id);
    const raw = localStorage.getItem(SEEN_CURATED_KEY);
    if (!raw) {
      // First visit: record current catalog silently (no spam).
      localStorage.setItem(SEEN_CURATED_KEY, JSON.stringify(ids));
      return;
    }
    const seen = new Set<string>(JSON.parse(raw) as string[]);
    const fresh = playlists.filter((p) => !seen.has(p.id));
    // Update seen immediately so we don't repeat.
    localStorage.setItem(SEEN_CURATED_KEY, JSON.stringify([...new Set([...seen, ...ids])]));
    if (fresh.length === 0) return;

    const first = fresh[0];
    const title = fresh.length === 1 ? 'New curated playlist just dropped' : `${fresh.length} new curated playlists just dropped`;
    const body = fresh.length === 1
      ? `"${first.title}" is ready in Browse — ${first.tracks.length} hand-picked tracks. Want the vibe?`
      : `"${first.title}" and more are waiting in Browse. Fresh picks, zero digging.`;

    // In-app toast (always)
    try { useUI.getState().showToast(fresh.length === 1 ? `New drop: ${first.title} ✨` : `${fresh.length} new curated playlists in Browse ✨`); } catch {}

    // System notification when permitted (intriguing but clear)
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const n = new Notification(title, {
        body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        tag: 'vispr-curated-drop',
        renotify: true,
        data: { url: '/?tab=browse' },
      } as NotificationOptions);
      n.onclick = () => {
        try { window.focus(); } catch {}
        try { useUI.getState().setTab('browse'); } catch {}
        n.close();
      };
    }
  } catch {
    // never break catalog loading
  }
}

export function CuratedPlaylistsSection(): JSX.Element {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch(CATALOG_URL).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (cancelled || !d?.playlists) return;
      const next = d as Catalog;
      setCatalog(next);
      notifyNewCuratedPlaylists(next.playlists);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const playlists = catalog?.playlists ?? [];
  if (playlists.length === 0) return <></>;
  const open = playlists.find((p) => p.id === openId) ?? null;
  return (
    <section className="curated-section" aria-label="Curated playlists">
      <div className="curated-head">
        <div>
          <span className="dj-kicker">Curated by Vispr</span>
          <h2 className="section-header" style={{ margin: '2px 0 0', padding: 0 }}>Starter playlists</h2>
          <p className="curated-sub">Small, hand-picked sets you can download. Downloaded songs go to your library and a matching playlist.</p>
        </div>
      </div>
      <div className="curated-grid">
        {playlists.map((p) => (
          <button key={p.id} type="button" className="curated-card" onClick={() => setOpenId(p.id)} style={{ ['--curated-accent' as string]: p.accent ?? 'var(--accent)' } as React.CSSProperties}>
            <div className="curated-card-top">
              <span className="curated-badge">{p.mood ?? 'Playlist'}</span>
              <span className="curated-count">{p.tracks.length} songs</span>
            </div>
            <div className="curated-card-title">{p.title}</div>
            <div className="curated-card-desc">{p.description}</div>
            <div className="curated-card-foot"><span>Open list</span><span aria-hidden="true">→</span></div>
          </button>
        ))}
      </div>
      {open && <CuratedPlaylistSheet playlist={open} onClose={() => setOpenId(null)} />}
    </section>
  );
}

function CuratedPlaylistSheet({ playlist, onClose }: { playlist: CuratedPlaylist; onClose: () => void }): JSX.Element {
  const tracks = useLibrary((s) => s.tracks);
  const addTracks = useLibrary((s) => s.addTracks);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const addToPlaylist = useLibrary((s) => s.addToPlaylist);
  const showToast = useUI((s) => s.showToast);
  const ytdlpServer = useSettings((s) => s.ytdlpServer);
  const ytdlpToken = useSettings((s) => s.ytdlpToken);
  const existingByYt = useMemo(() => {
    const m = new Map<string, Track>();
    for (const t of tracks) {
      const ytId = t.youtubeId ?? (t.id.startsWith('y-') ? t.id.slice(2) : undefined);
      if (ytId) m.set(ytId, t);
    }
    return m;
  }, [tracks]);
  const [selected, setSelected] = useState<Record<string, boolean>>(() => Object.fromEntries(playlist.tracks.map((t) => [t.id, !existingByYt.has(t.youtubeId)])));
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const selectedItems = playlist.tracks.filter((t) => selected[t.id]);
  const totalSec = selectedItems.reduce((s, t) => s + (t.durationSec ?? 0), 0);
  const estMb = Math.max(1, Math.round((totalSec / 60) * 1.2));
  const allSelected = playlist.tracks.every((t) => selected[t.id]);
  const toggle = (id: string): void => setSelected((p) => ({ ...p, [id]: !p[id] }));

  const downloadSelected = async (): Promise<void> => {
    if (busy) return;
    const items = playlist.tracks.filter((t) => selected[t.id]);
    if (items.length === 0) { showToast('Select at least one song'); return; }
    if (!ytdlpServer) { showToast('Set YouTube download server in Settings first'); return; }
    setBusy(true);
    let done = 0; let imported = 0; let skipped = 0; let failed = 0;
    const trackIds: string[] = [];
    let target = useLibrary.getState().playlists.find((p) => p.name === playlist.title);
    let targetId = target?.id;
    if (!targetId) targetId = createPlaylist(playlist.title);
    for (const item of items) {
      const existing = existingByYt.get(item.youtubeId);
      if (existing) { trackIds.push(existing.id); skipped++; done++; setProgress({ done, total: items.length, label: `Already in library: ${item.title}` }); continue; }
      setProgress({ done, total: items.length, label: `Downloading: ${item.title}` });
      try {
        const url = `https://www.youtube.com/watch?v=${item.youtubeId}`;
        const dl = await downloadAudioViaYtDlp(ytdlpServer, ytdlpToken, url);
        const trackId = `y-${item.youtubeId}`;
        let artwork: string | undefined;
        try { const resp = await fetch(`https://img.youtube.com/vi/${item.youtubeId}/hqdefault.jpg`, { mode: 'cors' }); if (resp.ok) artwork = (await blobToDataUrl(await resp.blob())) ?? undefined; } catch { /* optional */ }
        // Best-effort AI metadata (server-side Gemini). Never blocks download.
        let ai: GeminiMetadata | null = null;
        try { ai = (await requestGeminiMetadata(item.title, item.artist)).meta; } catch { /* optional */ }
        const genres = ai?.genres?.length ? mapGeminiGenres(ai.genres) : {};
        const track: Track = {
          id: trackId,
          title: ai?.title || item.title,
          artist: ai?.artists?.[0] || item.artist,
          artists: ai?.artists?.length ? ai.artists : undefined,
          album: item.album || ai?.album || 'Single',
          genre1: genres.genre1 || item.genre,
          genre2: genres.genre2,
          language: ai?.language || item.language,
          mood: ai?.mood || undefined,
          tags: ai?.tags?.length ? ai.tags : undefined,
          year: ai?.year ?? undefined,
          fileName: dl.filename,
          path: dl.filename,
          source: 'file',
          size: dl.blob.size,
          addedAt: Date.now(),
          duration: item.durationSec,
          artwork,
          catalogHookStartSec: item.entrySec,
          catalogHookEndSec: item.exitSec,
        };
        const file = new File([dl.blob], dl.filename, { type: dl.blob.type || 'audio/mp4' });
        try { await db.saveFileBlob(trackId, file); } catch { /* storage may fail */ }
        await addTracks([track]);
        trackIds.push(trackId); imported++;
      } catch { failed++; }
      done++; setProgress({ done, total: items.length, label: `Processed ${done}/${items.length}` });
    }
    if (trackIds.length > 0) {
      const fresh = useLibrary.getState().playlists.find((p) => p.id === targetId) ?? useLibrary.getState().playlists.find((p) => p.name === playlist.title);
      const pid = fresh?.id ?? targetId; const existingIds = new Set(fresh?.trackIds ?? []); const newIds = trackIds.filter((id) => !existingIds.has(id));
      if (newIds.length > 0) addToPlaylist(pid, newIds);
    }
    setBusy(false); setProgress(null);
    showToast(`Imported ${imported}, skipped ${skipped}, failed ${failed}`);
  };

  return (
    <div className="curated-sheet-backdrop" role="dialog" aria-modal="true" aria-label={playlist.title}>
      <div className="curated-sheet">
        <div className="curated-sheet-head">
          <div>
            <span className="dj-kicker">Curated playlist</span>
            <h2 style={{ margin: '4px 0 6px', fontSize: 28, letterSpacing: '-0.02em' }}>{playlist.title}</h2>
            <p className="curated-sub" style={{ margin: 0 }}>{playlist.description}</p>
            <p className="curated-meta">{playlist.tracks.length} songs · est. {estMb} MB for selected · downloads stay on this device</p>
          </div>
          <button type="button" className="dj-icon-btn" onClick={onClose} aria-label="Close"><CloseIcon size={20} /></button>
        </div>
        <div className="curated-sheet-actions">
          <button type="button" className="ds-btn ds-btn-glass" onClick={() => setSelected(Object.fromEntries(playlist.tracks.map((t) => [t.id, !allSelected])))}>{allSelected ? 'Clear selection' : 'Select all'}</button>
          <button type="button" className="ds-btn ds-btn-primary" onClick={() => void downloadSelected()} disabled={busy || selectedItems.length === 0}><DownloadIcon size={16} /> {busy ? 'Downloading…' : `Download selected (${selectedItems.length})`}</button>
        </div>
        {progress && <div className="curated-progress" role="status"><span>{progress.label}</span><span>{progress.done}/{progress.total}</span></div>}
        <p className="curated-note"><SparklesIcon size={13} /> Starter catalog (small). Hook start/end hints are stored for future hook-mode use; full hook integration comes next.</p>
        <div className="curated-track-list">
          {playlist.tracks.map((t, i) => {
            const already = existingByYt.has(t.youtubeId);
            return (
              <label key={t.id} className={`curated-track-row ${already ? 'is-owned' : ''}`}>
                <input type="checkbox" checked={!!selected[t.id]} onChange={() => toggle(t.id)} disabled={busy} />
                <span className="curated-track-num">{i + 1}</span>
                <Artwork src={`https://img.youtube.com/vi/${t.youtubeId}/hqdefault.jpg`} className="curated-track-art" placeholderSize={18} alt="" />
                <span className="curated-track-main"><strong>{t.title}</strong><small>{t.artist}{t.language ? ` · ${t.language}` : ''}{t.genre ? ` · ${t.genre}` : ''}</small></span>
                <span className="curated-track-meta">{already ? <span className="curated-owned">In library</span> : <span className="curated-size">~{Math.max(1, Math.round(((t.durationSec ?? 180) / 60) * 1.2))} MB</span>}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
