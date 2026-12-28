import type { JSX } from 'react';
import {
  DJ_HISTORY_KIND_LABELS,
  DJ_HISTORY_LIMIT,
  type DjHistoryEntry,
} from '../../lib/djHistory';
import { ChevronRightIcon, CloseIcon, HistoryIcon } from '../Icons';
import { formatHistoryWhen } from './djHelpers';

interface DjAiInfoModalProps {
  onClose: () => void;
}

export function DjAiInfoModal({ onClose }: DjAiInfoModalProps): JSX.Element {
  return (
    <div className="dj-info-backdrop" onClick={onClose}>
      <div
        className="dj-info-modal"
        role="dialog"
        aria-modal="true"
        aria-label="How Plan with AI works"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dj-info-head">
          <span className="dj-step">AI</span>
          <h2>Plan with AI</h2>
          <button
            type="button"
            className="dj-info-close"
            aria-label="Close info"
            onClick={onClose}
            autoFocus
          >
            <CloseIcon size={18} />
          </button>
        </div>
        <p>Describe the set you want. Your local library and curated catalog are searched first.</p>
        <p>For recent, seasonal or online song requests, the server picks a configured tool: YouTube search or Gemini Google Search grounding resolved to real YouTube IDs.</p>
        <p>Only individual songs are used (no compilations or playlists). It proposes tracks for review; nothing plays until you choose.</p>
      </div>
    </div>
  );
}

interface DjHistoryModalProps {
  entries: DjHistoryEntry[];
  onClose: () => void;
  onRestore: (entry: DjHistoryEntry) => void;
  onClear: () => void;
}

export function DjHistoryModal({ entries, onClose, onRestore, onClear }: DjHistoryModalProps): JSX.Element {
  return (
    <div className="dj-info-backdrop" onClick={onClose}>
      <div
        className="dj-info-modal dj-history-modal"
        role="dialog"
        aria-modal="true"
        aria-label="DJ set history"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dj-info-head">
          <span className="dj-history-mark" aria-hidden="true"><HistoryIcon size={16} /></span>
          <h2>History</h2>
          <button
            type="button"
            className="dj-info-close"
            aria-label="Close history"
            onClick={onClose}
            autoFocus
          >
            <CloseIcon size={18} />
          </button>
        </div>
        {entries.length === 0 ? (
          <div className="dj-history-empty">
            <p>No sets yet.</p>
            <p>Sets you build or apply appear here, up to the last {DJ_HISTORY_LIMIT}.</p>
          </div>
        ) : (
          <>
            <p className="dj-history-note">Your last {entries.length} of up to {DJ_HISTORY_LIMIT} sets on this device.</p>
            <ul className="dj-history-list">
              {entries.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="dj-history-item"
                    onClick={() => onRestore(entry)}
                    aria-label={`Open ${entry.title}`}
                  >
                    <span className="dj-history-main">
                      <span className="dj-history-title">{entry.title}</span>
                      <span className="dj-history-desc">
                        {entry.songCount} {entry.songCount === 1 ? 'song' : 'songs'} · {DJ_HISTORY_KIND_LABELS[entry.kind]} · {formatHistoryWhen(entry.createdAt)}
                      </span>
                    </span>
                    <span className="dj-history-open" aria-hidden="true"><ChevronRightIcon size={18} /></span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="dj-history-foot">
              <button type="button" className="dj-text-btn" onClick={onClear}>
                Clear history
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
