import { useState } from 'react';
import type { JSX } from 'react';
import { useLibrary } from '../store/library';
import { useSettings } from '../store/settings';
import { isYouTubeUrl, resolveViaYtDlp } from '../lib/ytdlp';
import type { YtItem } from '../lib/ytdlp';
import { FolderIcon, SpinnerIcon, ChevronRightIcon, ChevronDownIcon, MusicNoteIcon } from './Icons';
import { ImportConfirmSheet } from './ImportConfirmSheet';
import type { ImportOverrides } from './ImportConfirmSheet';
import { ManualImportSheet } from './ManualImportSheet';
import { PostImportSheet } from './PostImportSheet';

export function ImportBar({
  compact = false,
  onPasteShare,
  onReceiveShare,
}: {
  compact?: boolean;
  onPasteShare?: () => void;
  onReceiveShare?: () => void;
}): JSX.Element {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [pendingItems, setPendingItems] = useState<YtItem[] | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [postImportIds, setPostImportIds] = useState<string[] | null>(null);

  const importFromUrl = useLibrary((s) => s.importFromUrl);
  const importYouTube = useLibrary((s) => s.importYouTube);
  const rescanFolder = useLibrary((s) => s.rescanFolder);
  const connectFolder = useLibrary((s) => s.connectFolder);
  const hasFolderTracks = useLibrary((s) => s.tracks.some((t) => t.source === 'dir'));

  const ytdlpServer = useSettings((s) => s.ytdlpServer);
  const ytdlpToken = useSettings((s) => s.ytdlpToken);
  const confirmImport = useSettings((s) => s.confirmImport);
  const setConfirmImport = useSettings((s) => s.setConfirmImport);
  const isYt = url.trim().length > 0 && isYouTubeUrl(url);

  const downloadDirName = useLibrary((s) => s.downloadDirName);
  const downloadDirNeedsAuth = useLibrary((s) => s.downloadDirNeedsAuth);
  const hasFolderSupport = useLibrary((s) => s.hasFolderSupport);
  const chooseDownloadFolder = useLibrary((s) => s.chooseDownloadFolder);
  const clearDownloadFolder = useLibrary((s) => s.clearDownloadFolder);

  const runAutoImport = async (
    trimmed: string,
    overrides?: Record<string, ImportOverrides>,
    onProgress?: (done: number, total: number, label: string) => void
  ): Promise<string[]> => {
    const res = await importYouTube(trimmed, onProgress, overrides);
    const parts = [`Imported ${res.imported}`];
    if (res.skipped > 0) parts.push(`${res.skipped} already in library`);
    if (res.failed > 0) parts.push(`${res.failed} failed`);
    setStatusText(parts.join(' · ') + (res.imported > 0 ? ' — check Recently Added' : ''));
    setUrl('');
    return res.trackIds;
  };

  const handleImport = async (): Promise<void> => {
    const trimmed = url.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setStatusText(null);
    try {
      if (!isYt) {
        setStatusText('Fetching…');
        const beforeIds = new Set(useLibrary.getState().tracks.map((t) => t.id));
        await importFromUrl(trimmed);
        const afterIds = useLibrary.getState().tracks.map((t) => t.id);
        const newIds = afterIds.filter((id) => !beforeIds.has(id));
        setStatusText('Imported — check Recently Added');
        setUrl('');
        if (newIds.length > 0) {
          setBusy(false);
          setPostImportIds(newIds);
          return;
        }
        return;
      }
      if (mode === 'manual') {
        setBusy(false);
        setManualOpen(true);
        return;
      }
      setStatusText('Resolving…');
      if (confirmImport) {
        // Resolve first so the user can review/edit before anything downloads.
        const items = await resolveViaYtDlp(ytdlpServer, ytdlpToken, trimmed);
        if (items.length === 0) throw new Error('No videos found for that link');
        setBusy(false);
        setPendingItems(items);
        return;
      }
      setStatusText('Downloading…');
      const trackIds = await runAutoImport(trimmed, undefined, (done, total, label) =>
        setStatusText(total > 0 && done < total ? `Downloading ${done + 1}/${total} — ${label}` : label)
      );
      if (trackIds.length > 0) {
        setBusy(false);
        setPostImportIds(trackIds);
        return;
      }
    } catch (e) {
      setStatusText(null);
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmedImport = async (overrides: Record<string, ImportOverrides>, dontAskAgain: boolean): Promise<void> => {
    const trimmed = url.trim();
    setPendingItems(null);
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    setStatusText('Downloading…');
    try {
      if (dontAskAgain) setConfirmImport(false);
      const trackIds = await runAutoImport(trimmed, overrides, (done, total, label) =>
        setStatusText(total > 0 && done < total ? `Downloading ${done + 1}/${total} — ${label}` : label)
      );
      // No PostImportSheet here — the user already reviewed & confirmed every
      // song in the wizard, so the "Tag Your Music" form would just repeat it.
      if (trackIds.length > 0) {
        setBusy(false);
        return;
      }
    } catch (e) {
      setStatusText(null);
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`import-bar${compact ? ' import-bar-compact' : ''}`}>
      <div className="import-bar-row">
        <input
          className="search-input import-bar-input"
          placeholder="Audio file link or YouTube URL"
          aria-label="Audio file link or YouTube video or playlist URL"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleImport();
          }}
          autoCorrect="off"
          autoCapitalize="off"
        />
        <button className="ds-btn ds-btn-primary import-bar-add" onClick={() => void handleImport()} disabled={busy}>
          {busy ? <SpinnerIcon size={16} /> : isYt && mode === 'manual' ? <ChevronRightIcon size={15} /> : <MusicNoteIcon size={15} />} Add
        </button>
      </div>

      {isYt && !busy && !pendingItems && !manualOpen && (
        <div className="import-bar-modes" role="group" aria-label="YouTube import mode">
          {(
            [
              ['auto', 'Auto download'],
              ['manual', 'Manual song']
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`ds-toggle-chip ${mode === value ? 'is-on' : ''}`}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!compact && (
        <div className="import-bar-utilities">
          {onPasteShare && (
            <button
              type="button"
              className="ds-btn ds-btn-ghost ds-btn-sm import-bar-utility-btn"
              aria-label="Paste a shared link or payload"
              onClick={onPasteShare}
            >
              Paste share
            </button>
          )}
          {onReceiveShare && (
            <button
              type="button"
              className="ds-btn ds-btn-ghost ds-btn-sm import-bar-utility-btn"
              aria-label="Receive shared files from this device"
              onClick={onReceiveShare}
            >
              Receive share
            </button>
          )}
          {hasFolderSupport && (
            <details className="import-bar-folder">
              <summary className="import-bar-folder-summary">
                <FolderIcon size={14} />
                <span>Folder options</span>
                {downloadDirNeedsAuth && <span className="import-bar-folder-flag">Access needed</span>}
                <ChevronDownIcon size={14} />
              </summary>
              <div className="import-bar-folder-body">
                <div className="import-bar-secondary">
                  {downloadDirName ? (
                    <>
                      <span className="import-bar-note">
                        Downloads saved to <b>{downloadDirName}</b>
                      </span>
                      <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void chooseDownloadFolder()}>
                        Change
                      </button>
                      <button
                        className="ds-btn ds-btn-ghost ds-btn-sm"
                        onClick={() => void clearDownloadFolder()}
                      >
                        Stop saving copies
                      </button>
                      {downloadDirNeedsAuth && (
                        <span className="import-bar-note import-bar-warn">
                          Folder access needs to be re-granted.
                          <button
                            className="ds-btn ds-btn-ghost ds-btn-sm"
                            onClick={() => void chooseDownloadFolder()}
                          >
                            Reconnect folder
                          </button>
                        </span>
                      )}
                    </>
                  ) : (
                    <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void chooseDownloadFolder()}>
                      <FolderIcon size={15} /> Save downloads to a folder (optional)
                    </button>
                  )}
                </div>

                <div className="import-bar-secondary">
                  {hasFolderTracks ? (
                    <>
                      <span className="import-bar-note">Music folder linked</span>
                      <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void rescanFolder()}>
                        Rescan folder
                      </button>
                      <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void connectFolder()}>
                        Change folder
                      </button>
                    </>
                  ) : (
                    <button className="ds-btn ds-btn-ghost ds-btn-sm" onClick={() => void connectFolder()}>
                      <FolderIcon size={15} /> Connect music folder
                    </button>
                  )}
                </div>
              </div>
            </details>
          )}
        </div>
      )}

      {statusText && (
        <p className="import-bar-status" role="status">
          {busy ? <SpinnerIcon size={13} /> : null}
          {statusText}
        </p>
      )}
      {error && <p className="import-bar-error" role="alert">{error}</p>}

      {pendingItems && (
        <ImportConfirmSheet
          items={pendingItems}
          onConfirm={(overrides, dontAsk) => void handleConfirmedImport(overrides, dontAsk)}
          onCancel={() => setPendingItems(null)}
        />
      )}

      {manualOpen && <ManualImportSheet url={url.trim()} onClose={() => setManualOpen(false)} />}

      {postImportIds && (
        <PostImportSheet trackIds={postImportIds} onClose={() => setPostImportIds(null)} />
      )}
    </div>
  );
}
