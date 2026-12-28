import type { JSX } from 'react';
import type { CuratedSet } from '../../lib/curatedCatalog';
import type { Track } from '../../types';
import { CloseIcon, MusicNoteIcon, SearchIcon, SparklesIcon } from '../Icons';
import { setsForCategory } from './djHelpers';

interface DjRefineStepProps {
  categoryId: string;
  catalogSets: CuratedSet[];
  activeCatalogSet: CuratedSet | null;
  selectedSetIds: string[];
  setPillCounts: Map<string, number>;
  onToggleSet: (id: string) => void;
  tracks: Track[];
  libQuery: string;
  onLibQueryChange: (value: string) => void;
  extraTrackIds: string[];
  byId: Record<string, Track>;
  onToggleExtra: (id: string) => void;
  onRemoveExtra: (id: string) => void;
  onBack: () => void;
  onMakeSet: () => void;
}

export function DjRefineStep({
  categoryId,
  catalogSets,
  activeCatalogSet,
  selectedSetIds,
  setPillCounts,
  onToggleSet,
  tracks,
  libQuery,
  onLibQueryChange,
  extraTrackIds,
  byId,
  onToggleExtra,
  onRemoveExtra,
  onBack,
  onMakeSet,
}: DjRefineStepProps): JSX.Element {
  return (
    <section className="dj-panel">
      <div className="dj-panel-heading compact">
        <span className="dj-step">2</span>
        <div>
          <h2>Pick sets &amp; songs</h2>
          <p>Select one or more sets, then optionally add songs from your library.</p>
        </div>
      </div>

      <div className="dj-filter-group" style={{ marginTop: 4 }}>
        <span className="dj-filter-label">Sets (select multiple)</span>
        <div className="dj-set-picker" aria-label="Choose curated sets">
          {setsForCategory(categoryId, catalogSets).map((set) => {
            const active = selectedSetIds.includes(set.id) || (selectedSetIds.length === 0 && activeCatalogSet?.id === set.id);
            return (
              <button key={set.id} type="button" className={`dj-set-pill ${active ? 'is-active' : ''}`} onClick={() => onToggleSet(set.id)} aria-pressed={active} title={set.description}>{set.label} <span className="ds-chip-count">{setPillCounts.get(set.id) ?? set.tracks.length}</span></button>
            );
          })}
        </div>
        <p className="dj-category-desc" style={{ marginTop: 6 }}>Pick more than one set for a longer mix.</p>
      </div>

      <div className="dj-filter-group" style={{ marginTop: 14 }}>
        <span className="dj-filter-label">Add songs from your library (optional)</span>
        <div className="dj-search-wrap">
          <SearchIcon size={18} />
          <input className="dj-search-input" type="search" placeholder="Search your library to add songs..." value={libQuery} onChange={(e) => onLibQueryChange(e.target.value)} aria-label="Search library songs to add" />
          {libQuery && <button type="button" className="dj-clear-btn" onClick={() => onLibQueryChange('')} aria-label="Clear library search"><CloseIcon size={15} /></button>}
        </div>
        {libQuery.trim() && (
          <div className="dj-seed-results" role="listbox" aria-label="Library search results">
            {tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(libQuery.trim().toLowerCase())).slice(0, 8).map((t) => {
              const added = extraTrackIds.includes(t.id);
              const hasYt = Boolean((t as { youtubeId?: unknown }).youtubeId || String((t as { id?: unknown }).id || '').startsWith('y-'));
              return (
                <button key={t.id} type="button" className={`dj-seed-result ${added ? 'is-selected' : ''}`} onClick={() => onToggleExtra(t.id)} aria-pressed={added}>
                  <MusicNoteIcon size={16} />
                  <span><strong>{t.title}</strong><small>{t.artist}{!hasYt ? ' · local file' : ''}</small></span>
                  <span style={{ marginLeft: 'auto', fontWeight: 800 }}>{added ? 'Added' : 'Add'}</span>
                </button>
              );
            })}
          </div>
        )}
        {extraTrackIds.length > 0 && (
          <div className="dj-seed-pills" style={{ marginTop: 8 }}>
            {extraTrackIds.map((id) => {
              const t = byId[id];
              if (!t) return null;
              return <button key={id} type="button" className="dj-seed-pill" onClick={() => onRemoveExtra(id)} aria-label={`Remove ${t.title}`}>{t.title} <CloseIcon size={14} /></button>;
            })}
            <span className="dj-category-desc">{extraTrackIds.length} song(s) added</span>
          </div>
        )}
      </div>

      <div className="dj-step-actions">
        <button type="button" className="ds-btn ds-btn-glass" onClick={onBack}>Back</button>
        <button type="button" className="ds-btn ds-btn-primary" onClick={onMakeSet}><SparklesIcon size={16} /> Make my set</button>
      </div>
    </section>
  );
}
