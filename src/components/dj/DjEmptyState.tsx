import { useState, type JSX } from 'react';
import { DEMO_TRACK_COUNT, seedDemoLibrary } from '../../lib/demoLibrary';
import { useUI } from '../../store/ui';
import { ChevronLeftIcon, MusicNoteIcon, SparklesIcon, SpinnerIcon } from '../Icons';
import { DjCatalogNotice } from './DjCatalogNotice';
import type { DjCatalogState } from './useDjCatalog';

interface DjEmptyStateProps {
  libraryLoading: boolean;
  catalog: DjCatalogState;
  onClose: () => void;
}

export function DjEmptyState({ libraryLoading, catalog, onClose }: DjEmptyStateProps): JSX.Element {
  const showToast = useUI((s) => s.showToast);
  const [demoLoading, setDemoLoading] = useState(false);

  return (
    <div className="dj-empty-state">
      <div className="dj-empty-icon"><MusicNoteIcon size={38} /></div>
      <h2>{libraryLoading ? 'Loading your library.' : 'DJ needs music to work with'}</h2>
      <p>{libraryLoading ? 'Your local music library is still loading.' : 'Import songs, connect your music folder, or load the demo library of real songs. You can also start from curated sets and discovered songs.'}</p>
      <DjCatalogNotice catalog={catalog} />
      <div className="dj-empty-actions">
        <button
          type="button"
          className="ds-btn ds-btn-primary"
          disabled={demoLoading || libraryLoading}
          onClick={() => {
            if (demoLoading) return;
            setDemoLoading(true);
            void seedDemoLibrary()
              .then((res) => showToast(res.added > 0 ? 'Demo library loaded' : 'Demo library is already in your library'))
              .catch(() => showToast('Could not load the demo library'))
              .finally(() => setDemoLoading(false));
          }}
        >
          {demoLoading ? <SpinnerIcon size={16} /> : <SparklesIcon size={16} />} {demoLoading ? 'Preparing demo tracks…' : `Load Demo Library (${DEMO_TRACK_COUNT} tracks)`}
        </button>
        <button className="ds-btn ds-btn-glass" onClick={onClose}><ChevronLeftIcon size={18} /> Back to music</button>
      </div>
    </div>
  );
}
