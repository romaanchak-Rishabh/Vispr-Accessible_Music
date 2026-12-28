import type { JSX } from 'react';
import { Artwork } from '../Artwork';
import { LockIcon, SparklesIcon, TrashIcon } from '../Icons';
import { getTrackProfile } from '../../lib/classifier';
import { energyLabel, inferTrackEnergy } from '../../lib/djEngine';
import { haptic } from '../../lib/haptics';
import { useLibrary } from '../../store/library';
import { usePlayer } from '../../store/player';
import { useDj } from '../../store/dj';
import { formatArtist } from '../../types';

interface DjTrackCardProps {
  id: string;
  index: number;
  total: number;
  reason: string;
  locked: boolean;
  onKeep: () => void;
  onRemove: () => void;
}

export function DjTrackCard({ id, index, total, reason, locked, onKeep, onRemove }: DjTrackCardProps): JSX.Element | null {
  const track = useLibrary((s) => s.byId[id]);
  const lessOfArtist = useDj((s) => s.lessOfArtist);
  const playTracks = usePlayer((s) => s.playTracks);
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const isPlaying = usePlayer((s) => s.isPlaying);
  if (!track) return null;
  const profile = getTrackProfile(track);
  const energy = inferTrackEnergy(track);
  const genre = profile.genre1 !== 'unknown' ? profile.genre1 : track.genre1 ?? track.genre;
  const isCurrent = currentId === id;
  const arc = total > 1 ? index / (total - 1) : 0;
  const arcLabel = index === 0 ? 'Open' : index === total - 1 ? 'Close' : arc < 0.35 ? 'Build' : arc < 0.75 ? 'Peak' : 'Wind-down';

  return (
    <li className={`dj-track-card ${isCurrent ? 'is-current' : ''}`} style={{ animationDelay: `${Math.min(index, 12) * 28}ms` }}>
      <div className="dj-track-index" aria-hidden="true">{isCurrent && isPlaying ? <span className="dj-eq"><i /><i /><i /></span> : String(index + 1).padStart(2, '0')}</div>
      <button type="button" className="dj-track-main" onClick={() => { haptic('medium'); playTracks(useLibrary.getState().tracks.filter((t) => useDj.getState().session?.trackIds.includes(t.id)).sort((a, b) => (useDj.getState().session?.trackIds.indexOf(a.id) ?? 0) - (useDj.getState().session?.trackIds.indexOf(b.id) ?? 0)), index, `DJ - ${useDj.getState().session?.label ?? 'Set'}`); }} aria-label={`Play ${track.title} by ${formatArtist(track)} and continue the DJ set`}>
        <Artwork src={track.artwork} className="dj-track-art" placeholderSize={22} alt="" />
        <span className="dj-track-info">
          <span className="dj-track-title">{track.title}</span>
          <span className="dj-track-artist">{formatArtist(track)}</span>
          <span className="dj-track-meta">
            <span className="dj-badge dj-badge-arc">{arcLabel}</span>
            {track.mood && <span className="dj-badge">{track.mood}</span>}
            {genre && <span className="dj-badge">{genre}</span>}
            {track.language && <span className="dj-badge">{track.language}</span>}
            {track.year && <span className="dj-badge">{track.year}</span>}
            <span className="dj-badge dj-badge-quiet">{energyLabel(energy)} (tag estimate)</span>
          </span>
          <span className="dj-track-why"><SparklesIcon size={13} /> {reason}</span>
        </span>
      </button>
      <div className="dj-track-actions">
        <button type="button" className={`dj-action-btn ${locked ? 'is-active' : ''}`} onClick={() => { haptic('light'); onKeep(); }} aria-pressed={locked} aria-label={locked ? `Stop keeping ${track.title}` : `Keep ${track.title} in the set`} title={locked ? 'Kept - click to unlock' : 'Keep in set'}><LockIcon size={16} /><span>{locked ? 'Kept' : 'Keep'}</span></button>
        <button type="button" className="dj-action-btn" onClick={() => { haptic('light'); lessOfArtist(track.artist); }} aria-label={`Use less of ${track.artist} in this set`} title={`Less of ${track.artist}`}><span>Less {track.artist.length > 13 ? `${track.artist.slice(0, 12)}.` : track.artist}</span></button>
        <button type="button" className="dj-action-btn dj-action-danger" onClick={() => { haptic('warning'); onRemove(); }} aria-label={`Remove ${track.title} from this set`} title="Remove from set"><TrashIcon size={16} /></button>
      </div>
    </li>
  );
}
