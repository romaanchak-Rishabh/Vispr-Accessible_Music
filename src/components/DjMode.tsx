import { useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { useDj, getDjLibraryFacets, type DjSession } from '../store/dj';
import { DJ_CATEGORIES, energyForCategory, inferTrackEnergy, energyLabel } from '../lib/djEngine';
import { getTrackProfile } from '../lib/classifier';
import { Artwork } from './Artwork';
import { formatArtist } from '../types';
import { ChevronLeftIcon, SparklesIcon, PlayIcon, PauseIcon, PrevIcon, NextIcon, QueueIcon, SpinnerIcon, MusicNoteIcon, HeartFillIcon, TrashIcon, LockIcon, ChevronDownIcon, SearchIcon, CloseIcon } from './Icons';

function categoryFor(id: string) {
  return DJ_CATEGORIES.find((c) => c.id === id) ?? DJ_CATEGORIES[0];
}

export function DjMode(): JSX.Element | null {
  const djOpen = useUI((s) => s.djOpen);
  const closeDj = useUI((s) => s.closeDj);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const toggleQueue = useUI((s) => s.toggleQueue);
  const showToast = useUI((s) => s.showToast);

  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const playlists = useLibrary((s) => s.playlists);
  const byId = useLibrary((s) => s.byId);

  const categoryId = useDj((s) => s.categoryId);
  const custom = useDj((s) => s.custom);
  const seed = useDj((s) => s.seed);
  const controls = useDj((s) => s.controls);
  const session = useDj((s) => s.session);
  const generate = useDj((s) => s.generate);
  const regenerate = useDj((s) => s.regenerate);
  const setCategory = useDj((s) => s.setCategory);
  const setCustom = useDj((s) => s.setCustom);
  const setSeed = useDj((s) => s.setSeed);
  const clearSeed = useDj((s) => s.clearSeed);
  const moreFamiliar = useDj((s) => s.moreFamiliar);
  const moreEnergetic = useDj((s) => s.moreEnergetic);
  const slower = useDj((s) => s.slower);
  const keepTrack = useDj((s) => s.keepTrack);
  const removeTrack = useDj((s) => s.removeTrack);
  const resetControls = useDj((s) => s.resetControls);
  const startSession = useDj((s) => s.startSession);

  const playerTrack = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const queueLength = usePlayer((s) => s.queue.length);

  const [seedQuery, setSeedQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showAllFilters, setShowAllFilters] = useState(false);
  const [step, setStep] = useState<'vibe' | 'refine' | 'set'>(() => (useDj.getState().session ? 'set' : 'vibe'));
  const [isGenerating, setIsGenerating] = useState(false);

  useEffect(() => {
    if (djOpen && status === 'ready' && tracks.length > 0 && !useDj.getState().session) {
      setStep('vibe'); // step-by-step: user picks vibe first (like NAUX flow)
    }
  }, [djOpen, status, tracks.length]);

  useEffect(() => {
    if (!djOpen) return;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') closeDj(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [djOpen, closeDj]);

  const facets = useMemo(() => getDjLibraryFacets(tracks), [tracks]);
  const seedResults = useMemo(() => {
    const q = seedQuery.trim().toLowerCase();
    if (!q) return { tracks: tracks.slice(0, 4), artists: [] as string[], playlists: playlists.slice(0, 3) };
    return {
      tracks: tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)).slice(0, 6),
      artists: [...new Set(tracks.map((t) => t.artist))].filter((a) => a.toLowerCase().includes(q)).slice(0, 4),
      playlists: playlists.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 4),
    };
  }, [seedQuery, tracks, playlists]);

  if (!djOpen) return null;

  const category = categoryFor(categoryId);
  const libraryEmpty = status !== 'ready' || tracks.length === 0;
  const estimatedMinutes = session
    ? Math.max(1, Math.round(session.trackIds.reduce((sum, id) => sum + ((byId[id]?.duration ?? 0) > 0 ? (byId[id]!.duration ?? 0) / 60 : 3.5), 0)))
    : 0;

  const handleStart = (): void => {
    if (startSession()) { closeDj(); showToast('AI DJ set started'); }
  };
  const generateAndOpenSet = (): void => {
    setIsGenerating(true);
    setStep('set');
    window.setTimeout(() => { generate(); setIsGenerating(false); }, 220);
  };
  const regenerateWithSkeleton = (): void => {
    setIsGenerating(true);
    window.setTimeout(() => { regenerate(); setIsGenerating(false); }, 180);
  };

  return (
    <div className="dj-overlay" role="dialog" aria-modal="true" aria-label="AI DJ">
      <div className="dj-aurora" aria-hidden="true" />
      <div className="dj-shell">
        <header className="dj-header">
          <button className="dj-exit-btn" onClick={closeDj} aria-label="Exit AI DJ and return to your music">
            <ChevronLeftIcon size={22} />
            <span>Exit AI DJ</span>
          </button>
          <div className="dj-brand">
            <span className="dj-brand-mark" aria-hidden="true"><SparklesIcon size={18} /></span>
            <div>
              <div className="dj-brand-title">AI DJ</div>
              <div className="dj-brand-sub">Uses only music already in your library</div>
            </div>
          </div>
          <button className="dj-header-queue-btn" onClick={() => toggleQueue()} aria-label={`Open now playing queue (${queueLength} tracks)`}>
            <QueueIcon size={19} />
            <span>Queue</span>
          </button>
        </header>

        <div className="dj-scroll">
          {libraryEmpty ? (
            <div className="dj-empty-state">
              <div className="dj-empty-icon"><MusicNoteIcon size={38} /></div>
              <h2>{status === 'loading' ? 'Loading your library.' : 'AI DJ needs music to work with'}</h2>
              <p>{status === 'loading' ? 'Your local music library is still loading.' : 'Import songs or connect your music folder first. AI DJ only mixes tracks that are already in your library.'}</p>
              <button className="ds-btn ds-btn-glass" onClick={closeDj}><ChevronLeftIcon size={18} /> Back to music</button>
            </div>
          ) : (
            <div className="dj-layout">
              <div style={{ gridColumn: '1 / -1' }}>
                <div className="dj-steps" aria-label="AI DJ steps">
                  <button type="button" className={`dj-step-pill ${step === 'vibe' ? 'is-active' : 'is-done'}`} onClick={() => setStep('vibe')}><span className="dj-step-num">1</span> Pick vibe</button>
                  <button type="button" className={`dj-step-pill ${step === 'refine' ? 'is-active' : step === 'set' ? 'is-done' : ''}`} onClick={() => setStep('refine')}><span className="dj-step-num">2</span> Refine</button>
                  <button type="button" className={`dj-step-pill ${step === 'set' ? 'is-active' : ''}`} onClick={() => { if (session) setStep('set'); else generateAndOpenSet(); }}><span className="dj-step-num">3</span> Your set</button>
                </div>
              </div>

              <aside className="dj-setup" aria-label="Customize your set" style={{ display: step === 'set' ? 'none' : undefined }}>
                {step === 'vibe' && (
                  <section className="dj-panel">
                    <div className="dj-panel-heading">
                      <span className="dj-step">1</span>
                      <div>
                        <h2>Pick a vibe</h2>
                        <p>Choose the mood first. Then refine or generate your set.</p>
                      </div>
                    </div>
                    <div className="dj-category-grid" role="group" aria-label="Vibe categories">
                      {DJ_CATEGORIES.map((c) => (
                        <button key={c.id} type="button" className={`dj-category-card ${categoryId === c.id ? 'active' : ''}`} onClick={() => setCategory(c.id)} aria-pressed={categoryId === c.id} style={{ '--dj-card-gradient': c.gradient } as React.CSSProperties}>
                          <span className="dj-category-dot" aria-hidden="true" />
                          <span className="dj-category-text"><strong>{c.label}</strong><small>{c.tagline}</small></span>
                        </button>
                      ))}
                    </div>
                    <p className="dj-category-desc">{category.description}</p>
                    <div className="dj-step-actions">
                      <button type="button" className="ds-btn ds-btn-primary" onClick={() => setStep('refine')}>Continue</button>
                      <button type="button" className="ds-btn ds-btn-glass" onClick={generateAndOpenSet}><SparklesIcon size={16} /> Make my set now</button>
                    </div>
                  </section>
                )}

                {step === 'refine' && (
                  <>
                    <section className="dj-panel">
                      <div className="dj-panel-heading compact">
                        <span className="dj-step">2</span>
                        <div>
                          <h2>Focus your library</h2>
                          <p>Only tags actually present in your music are shown.</p>
                        </div>
                      </div>
                      <div className="dj-filter-group">
                        <span className="dj-filter-label">Energy feel</span>
                        <div className="dj-chip-row">
                          {[{ value: 'high', label: 'High energy' }, { value: 'medium', label: 'Balanced' }, { value: 'low', label: 'Low / slower' }].map((opt) => {
                            const active = custom?.kind === 'energy' && custom.value === opt.value;
                            return <button key={opt.value} type="button" className={`ds-chip ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => setCustom(active ? null : { kind: 'energy', value: opt.value, label: opt.label })}>{opt.label}</button>;
                          })}
                        </div>
                      </div>
                      {facets.genres.length > 0 && (
                        <div className="dj-filter-group">
                          <span className="dj-filter-label">Genre</span>
                          <div className="dj-chip-row">
                            {(showAllFilters ? facets.genres : facets.genres.slice(0, 5)).map((g) => {
                              const active = custom?.kind === 'genre' && custom.value === g.value;
                              return <button key={g.value} type="button" className={`ds-chip ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => setCustom(active ? null : { kind: 'genre', value: g.value, label: g.label })}>{g.label} <span className="ds-chip-count">{g.count}</span></button>;
                            })}
                          </div>
                        </div>
                      )}
                      {facets.languages.length > 0 && (
                        <div className="dj-filter-group">
                          <span className="dj-filter-label">Language</span>
                          <div className="dj-chip-row">
                            {(showAllFilters ? facets.languages : facets.languages.slice(0, 4)).map((l) => {
                              const active = custom?.kind === 'language' && custom.value === l.value;
                              return <button key={l.value} type="button" className={`ds-chip ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => setCustom(active ? null : { kind: 'language', value: l.value, label: l.label })}>{l.label} <span className="ds-chip-count">{l.count}</span></button>;
                            })}
                          </div>
                        </div>
                      )}
                      {(facets.genres.length > 5 || facets.languages.length > 4) && (
                        <button type="button" className="dj-text-btn" onClick={() => setShowAllFilters((v) => !v)}>{showAllFilters ? 'Show fewer filters' : 'Show all filters'} <ChevronDownIcon size={15} /></button>
                      )}
                      {custom && <button type="button" className="dj-text-btn" onClick={() => setCustom(null)}><CloseIcon size={14} /> Clear "{custom.label}" filter</button>}
                    </section>

                    <section className="dj-panel">
                      <div className="dj-panel-heading compact">
                        <span className="dj-step">3</span>
                        <div>
                          <h2>Optional seed</h2>
                          <p>Start from a song, artist or playlist you already have.</p>
                        </div>
                      </div>
                      {seed ? (
                        <div className="dj-seed-pill">
                          <span><small>Seed - {seed.kind}</small><strong>{seed.label}</strong></span>
                          <button type="button" className="dj-icon-btn" onClick={clearSeed} aria-label="Clear seed"><CloseIcon size={16} /></button>
                        </div>
                      ) : (
                        <button type="button" className="dj-seed-open" onClick={() => setSearchOpen((v) => !v)} aria-expanded={searchOpen}><SearchIcon size={17} /> Choose a seed track, artist or playlist</button>
                      )}
                      {(searchOpen || !seed) && !seed && (
                        <div className="dj-seed-search">
                          <div className="dj-search-wrap">
                            <SearchIcon size={17} />
                            <input type="search" className="dj-search-input" placeholder="Search your library." value={seedQuery} onChange={(e) => setSeedQuery(e.target.value)} aria-label="Search library for a seed" />
                          </div>
                          {seedQuery.trim() && (
                            <div className="dj-seed-results">
                              {seedResults.playlists.map((p) => (
                                <button key={p.id} type="button" className="dj-seed-result" onClick={() => { setSeed({ kind: 'playlist', id: p.id, label: p.name }); setSearchOpen(false); setSeedQuery(''); }}>
                                  <QueueIcon size={16} /><span><strong>{p.name}</strong><small>Playlist - {p.trackIds.length} songs</small></span>
                                </button>
                              ))}
                              {seedResults.artists.map((a) => (
                                <button key={a} type="button" className="dj-seed-result" onClick={() => { setSeed({ kind: 'artist', id: a.toLowerCase(), label: a }); setSearchOpen(false); setSeedQuery(''); }}>
                                  <MusicNoteIcon size={16} /><span><strong>{a}</strong><small>Artist</small></span>
                                </button>
                              ))}
                              {seedResults.tracks.map((t) => (
                                <button key={t.id} type="button" className="dj-seed-result" onClick={() => { setSeed({ kind: 'track', id: t.id, label: t.title }); setSearchOpen(false); setSeedQuery(''); }}>
                                  <Artwork src={t.artwork} className="dj-seed-art" placeholderSize={18} alt="" />
                                  <span><strong>{t.title}</strong><small>{formatArtist(t)}</small></span>
                                </button>
                              ))}
                              {seedResults.playlists.length + seedResults.artists.length + seedResults.tracks.length === 0 && <p className="dj-seed-empty">No matching songs, artists or playlists in your library.</p>}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="dj-step-actions">
                        <button type="button" className="ds-btn ds-btn-glass" onClick={() => setStep('vibe')}>Back</button>
                        <button type="button" className="ds-btn ds-btn-primary" onClick={generateAndOpenSet}><SparklesIcon size={16} /> Make my set</button>
                      </div>
                    </section>
                  </>
                )}
              </aside>

              <main className="dj-stage" aria-label="Generated DJ set" style={{ display: step !== 'set' ? 'none' : undefined }}>
                <div className="dj-stage-head">
                  <div>
                    <span className="dj-kicker">Your set</span>
                    <h1>{session?.label ?? `${category.label} set`}</h1>
                    <p className="dj-stage-meta">
                      {session ? `${session.trackIds.length} tracks` : 'Preparing.'}
                      {estimatedMinutes > 0 ? ` - about ${estimatedMinutes} min` : ''}
                      {' - '}local library only
                    </p>
                  </div>
                  <div className="dj-stage-actions">
                    <button type="button" className="ds-btn ds-btn-glass" onClick={() => setStep('refine')}>Edit choices</button>
                    <button type="button" className="ds-btn ds-btn-glass" onClick={regenerateWithSkeleton}><SparklesIcon size={17} /> Regenerate</button>
                    <button type="button" className="ds-btn ds-btn-primary" onClick={handleStart} disabled={!session || session.trackIds.length === 0}><PlayIcon size={18} /> Start set</button>
                  </div>
                </div>

                <div className="dj-tune-bar" role="group" aria-label="Fine-tune this set">
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-glass" onClick={moreFamiliar}><HeartFillIcon size={15} /> More familiar</button>
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-glass" onClick={moreEnergetic}><SparklesIcon size={15} /> More energetic</button>
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-glass" onClick={slower}>Slower / lower energy</button>
                  <button type="button" className="ds-btn ds-btn-sm ds-btn-ghost" onClick={resetControls}>Reset tuning</button>
                  <span className="dj-tune-state">Familiarity {controls.familiarity > 0 ? `+${Math.round(controls.familiarity * 100)}%` : controls.familiarity < 0 ? `${Math.round(controls.familiarity * 100)}%` : 'balanced'} - Energy aim {energyLabel(energyForCategory(category, custom) + controls.energy * 22)}</span>
                </div>

                <RefinementStatus session={session} onRetry={regenerateWithSkeleton} />

                {isGenerating && (
                  <div className="dj-skel is-pulsing" aria-label="Generating your DJ set" role="status">
                    <div className="dj-skel-skeleton">
                      {[0, 1, 2, 3, 4].map((i) => (
                        <div className="dj-skel-row" key={i}>
                          <div className="dj-skel-art dj-skel-block" />
                          <div className="dj-skel-lines">
                            <div className="dj-skel-line dj-skel-block" />
                            <div className="dj-skel-line short dj-skel-block" />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!isGenerating && session && session.trackIds.length === 0 ? (
                  <div className="dj-empty-set">
                    <div className="dj-empty-icon"><MusicNoteIcon size={32} /></div>
                    <h2>No set could be built</h2>
                    <p>{session.insufficientReason ?? 'Not enough matching music for these choices.'}</p>
                    <div className="dj-empty-actions">
                      {(custom || seed) && <button type="button" className="ds-btn ds-btn-primary" onClick={() => { if (custom) setCustom(null); if (seed) clearSeed(); }}>Clear filter and seed</button>}
                      <button type="button" className="ds-btn ds-btn-glass" onClick={regenerateWithSkeleton}>Try again</button>
                    </div>
                  </div>
                ) : !isGenerating && (
                  <ol className="dj-track-list">
                    {session?.trackIds.map((id, i) => (
                      <DjTrackCard key={id} id={id} index={i} total={session.trackIds.length} reason={session.reasons[id] ?? 'Selected from your library'} locked={controls.lockedTrackIds.includes(id)} onKeep={() => keepTrack(id)} onRemove={() => removeTrack(id)} />
                    ))}
                  </ol>
                )}

                <p className="dj-footnote">Why these songs: AI DJ uses your saved mood, genre, language, era, favourite and listening tags. It does not listen to audio or use external tracks. Energy is inferred from metadata tags, not measured BPM. Hook playback uses an optional experimental on-device estimate from the player's mode button.</p>
              </main>
            </div>
          )}
        </div>

        <footer className="dj-player-dock" aria-label="Now playing">
          {playerTrack ? (
            <>
              <button type="button" className="dj-dock-track" onClick={() => { closeDj(); openNowPlaying(); }} aria-label={`Open Now Playing for ${playerTrack.title}`}>
                <Artwork src={playerTrack.artwork} className="dj-dock-art" placeholderSize={18} alt="" />
                <span className="dj-dock-text"><strong>{playerTrack.title}</strong><small>{formatArtist(playerTrack)}</small></span>
              </button>
              <div className="dj-dock-controls">
                <button type="button" className="dj-icon-btn" onClick={() => previous()} aria-label="Previous track"><PrevIcon size={23} /></button>
                <button type="button" className="dj-dock-play" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'}>{isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}</button>
                <button type="button" className="dj-icon-btn" onClick={() => next(false)} aria-label="Next track"><NextIcon size={23} /></button>
              </div>
            </>
          ) : (
            <span className="dj-dock-idle">Nothing playing yet - start a set above.</span>
          )}
        </footer>
      </div>
    </div>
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

interface CardProps { id: string; index: number; total: number; reason: string; locked: boolean; onKeep: () => void; onRemove: () => void; }

function DjTrackCard({ id, index, total, reason, locked, onKeep, onRemove }: CardProps): JSX.Element | null {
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
      <button type="button" className="dj-track-main" onClick={() => playTracks(useLibrary.getState().tracks.filter((t) => useDj.getState().session?.trackIds.includes(t.id)).sort((a, b) => (useDj.getState().session?.trackIds.indexOf(a.id) ?? 0) - (useDj.getState().session?.trackIds.indexOf(b.id) ?? 0)), index, `AI DJ - ${useDj.getState().session?.label ?? 'Set'}`)} aria-label={`Play ${track.title} by ${formatArtist(track)} and continue the DJ set`}>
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
        <button type="button" className={`dj-action-btn ${locked ? 'is-active' : ''}`} onClick={onKeep} aria-pressed={locked} aria-label={locked ? `Stop keeping ${track.title}` : `Keep ${track.title} in the set`} title={locked ? 'Kept - click to unlock' : 'Keep in set'}><LockIcon size={16} /><span>{locked ? 'Kept' : 'Keep'}</span></button>
        <button type="button" className="dj-action-btn" onClick={() => lessOfArtist(track.artist)} aria-label={`Use less of ${track.artist} in this set`} title={`Less of ${track.artist}`}><span>Less {track.artist.length > 13 ? `${track.artist.slice(0, 12)}.` : track.artist}</span></button>
        <button type="button" className="dj-action-btn dj-action-danger" onClick={onRemove} aria-label={`Remove ${track.title} from this set`} title="Remove from set"><TrashIcon size={16} /></button>
      </div>
    </li>
  );
}
