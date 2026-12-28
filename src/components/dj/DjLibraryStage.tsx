import type { JSX } from 'react';
import type { DjSession } from '../../store/dj';
import { MusicNoteIcon, PlayIcon, SparklesIcon, SpinnerIcon } from '../Icons';
import { DjTrackCard } from './DjTrackCard';

interface DjLibraryStageProps {
  session: DjSession | null;
  categoryLabel: string;
  estimatedMinutes: number;
  isGenerating: boolean;
  lockedTrackIds: string[];
  onBackToRefine: () => void;
  onRegenerate: () => void;
  onStart: () => void;
  onKeepTrack: (id: string) => void;
  onRemoveTrack: (id: string) => void;
}

export function DjLibraryStage({
  session,
  categoryLabel,
  estimatedMinutes,
  isGenerating,
  lockedTrackIds,
  onBackToRefine,
  onRegenerate,
  onStart,
  onKeepTrack,
  onRemoveTrack,
}: DjLibraryStageProps): JSX.Element {
  return (
    <>
      <div className="dj-stage-head">
        <div>
          <span className="dj-kicker">Your set</span>
          <h1>{session?.label ?? `${categoryLabel} set`}</h1>
          <p className="dj-stage-meta">
            {session ? `${session.trackIds.length} tracks` : 'Preparing.'}
            {estimatedMinutes > 0 ? ` - about ${estimatedMinutes} min` : ''}
            {' - '}from your library
          </p>
        </div>
        <div className="dj-stage-actions">
          <button type="button" className="ds-btn ds-btn-glass" onClick={onBackToRefine}>Edit choices</button>
          <button type="button" className="ds-btn ds-btn-glass" onClick={onRegenerate}><SparklesIcon size={17} /> Regenerate</button>
          <button type="button" className="ds-btn ds-btn-primary" onClick={onStart} disabled={!session || session.trackIds.length === 0}><PlayIcon size={18} /> Start set</button>
        </div>
      </div>
      <RefinementStatus session={session} onRetry={onRegenerate} />
      {isGenerating ? (
        <ol className="dj-track-list dj-skeleton-list">{Array.from({ length: 6 }).map((_, i) => <li key={i} className="dj-track-card dj-skeleton-card"><div className="dj-skel-index" /><div className="dj-skel-art" /><div className="dj-skel-lines"><div className="dj-skel-line" /><div className="dj-skel-line short" /></div></li>)}</ol>
      ) : !session ? (
        <div className="dj-empty-state"><div className="dj-empty-icon"><SparklesIcon size={36} /></div><h2>Building your set.</h2><p>DJ is picking tracks for your set.</p></div>
      ) : session.trackIds.length === 0 ? (
        <div className="dj-empty-state"><div className="dj-empty-icon"><MusicNoteIcon size={36} /></div><h2>No matching tracks found</h2><p>Try a broader vibe, clear the search seed, or import more music.</p><button type="button" className="ds-btn ds-btn-glass" onClick={onRegenerate}>Try again</button></div>
      ) : (
        <ol className="dj-track-list">
          {session.trackIds.map((id, i) => (
            <DjTrackCard
              key={id}
              id={id}
              index={i}
              total={session.trackIds.length}
              reason={session.reasons[id] ?? 'Selected for your set'}
              locked={lockedTrackIds.includes(id)}
              onKeep={() => onKeepTrack(id)}
              onRemove={() => onRemoveTrack(id)}
            />
          ))}
        </ol>
      )}
      <p className="dj-footnote">Why these songs: DJ uses your saved mood, genre, language, era, favourite and listening tags. It does not listen to audio.</p>
    </>
  );
}

function RefinementStatus({ session, onRetry }: { session: DjSession | null; onRetry: () => void }): JSX.Element | null {
  if (!session) return null;
  if (session.refinement === 'refining') {
    const p = session.refinementProgress;
    return <div className="dj-refine-row is-active" role="status"><SpinnerIcon size={14} /><span>Local heuristic set ready. Improving in the background with an on-device semantic pass{p ? ` (${p.done}/${p.total})` : '.'}</span></div>;
  }
  if (session.refinement === 'refined') return <div className="dj-refine-row is-done" role="status"><SparklesIcon size={14} /><span>{session.refinementNote ?? 'Background semantic pass applied.'} You can start the set now.</span></div>;
  if (session.refinement === 'unavailable') return <div className="dj-refine-row is-local" role="status"><span>{session.refinementNote ?? 'Heuristic set ready; semantic refinement unavailable.'}</span><button type="button" className="dj-text-btn" onClick={onRetry}>Retry</button></div>;
  return <div className="dj-refine-row is-local" role="status"><span>Local heuristic set ready. Semantic pass not running right now.</span></div>;
}
