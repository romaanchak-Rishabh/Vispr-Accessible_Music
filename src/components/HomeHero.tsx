import { useMemo } from 'react';
import type { JSX } from 'react';
import { useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { getRecommendations } from '../lib/recommender';
import { formatArtist } from '../types';
import {
  SparklesIcon,
  PlayIcon,
  ShuffleIcon,
  MagnifyingGlassIcon,
  GearIcon,
  ChevronRightIcon,
} from './Icons';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'Late night';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  if (hour < 22) return 'Good evening';
  return 'Late night';
}

/**
 * Primary home action area: one obvious "Play now" path and one obvious AI DJ
 * entry, built from local heuristic picks so it renders immediately.
 */
export function HomeHero(): JSX.Element {
  const tracks = useLibrary((s) => s.tracks);
  const playlists = useLibrary((s) => s.playlists);
  const playTracks = usePlayer((s) => s.playTracks);
  const recentlyPlayed = usePlayer((s) => s.recentlyPlayed);
  const playCounts = usePlayer((s) => s.playCounts);
  const navigate = useUI((s) => s.navigate);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const openDj = useUI((s) => s.openDj);

  const favouriteIds = useMemo(
    () => new Set(tracks.filter((t) => !!t.favouritedAt).map((t) => t.id)),
    [tracks]
  );

  const mixTracks = useMemo(() => {
    if (tracks.length === 0) return [];
    const recentTracks = recentlyPlayed.map((e) => e.track);
    const recs = getRecommendations(
      tracks,
      playCounts,
      recentTracks,
      playlists,
      favouriteIds,
      25,
      Date.now()
    );
    const picked = recs.map((r) => r.track);
    return picked.length > 0 ? picked : tracks.slice(0, 25);
  }, [tracks, playCounts, recentlyPlayed, playlists, favouriteIds]);

  const topTrack = mixTracks[0] ?? tracks[0];
  if (!topTrack) return <></>;

  const playNow = (): void => {
    playTracks(mixTracks.length > 0 ? mixTracks : [topTrack], 0, 'Made For You');
    openNowPlaying();
  };

  const shufflePlay = (): void => {
    const queue = mixTracks.length > 0 ? mixTracks : [topTrack];
    const shuffled = [...queue]
      .map((t) => ({ t, key: Math.random() }))
      .sort((a, b) => a.key - b.key)
      .map(({ t }) => t);
    playTracks(shuffled, 0, 'Shuffle');
    openNowPlaying();
  };

  return (
    <section className="home-hero-v2" aria-label="Start listening">
      <div className="home-hero-top">
        <div>
          <p className="home-greeting">{getGreeting()}</p>
          <h1 className="home-title">What would you like to hear?</h1>
        </div>
        <div className="home-hero-tools">
          <button
            type="button"
            className="ds-icon-btn"
            aria-label="Search your library"
            title="Search"
            onClick={() => navigate({ type: 'search' })}
          >
            <MagnifyingGlassIcon size={20} />
          </button>
          <button
            type="button"
            className="ds-icon-btn"
            aria-label="Settings"
            title="Settings"
            onClick={() => navigate({ type: 'settings' })}
          >
            <GearIcon size={20} />
          </button>
        </div>
      </div>

      <div className="home-primary-grid">
        <div className="home-play-card">
          <div className="home-play-art" aria-hidden="true">
            <Artwork src={topTrack.artwork} className="home-play-art-img" placeholderSize={56} alt="" />
          </div>
          <div className="home-play-copy">
            <span className="home-kicker">
              <SparklesIcon size={13} /> Play now · {mixTracks.length} tracks from your library
            </span>
            <h2>{topTrack.title}</h2>
            <p>
              {formatArtist(topTrack)}
              {topTrack.album ? ` · ${topTrack.album}` : ''} — starts your personalised mix.
            </p>
            <div className="home-play-actions">
              <button
                type="button"
                className="ds-btn ds-btn-primary ds-btn-lg home-play-primary"
                onClick={playNow}
              >
                <PlayIcon size={20} /> Play now
              </button>
              <button type="button" className="ds-btn ds-btn-glass" onClick={shufflePlay}>
                <ShuffleIcon size={16} /> Shuffle
              </button>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="home-dj-card"
          onClick={openDj}
          aria-label="Open AI DJ to build a set from your library"
        >
          <span className="home-dj-orb" aria-hidden="true">
            <SparklesIcon size={24} />
          </span>
          <span className="home-dj-copy">
            <span className="home-kicker">AI DJ</span>
            <strong>Build a set for the moment</strong>
            <small>
              Party, workout, drive, throwbacks, language, genre or a seed song. Edit the queue before
              you play.
            </small>
          </span>
          <span className="home-dj-cta">
            Open AI DJ <ChevronRightIcon size={18} />
          </span>
        </button>
      </div>

      <p className="home-footnote">
        Every pick comes from songs already in your library. AI DJ reasons from your tags and listening
        history — it does not listen to the audio.
      </p>
    </section>
  );
}
