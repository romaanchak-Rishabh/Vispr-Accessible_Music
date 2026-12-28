/**
 * Tiny bridge between the player store (gesture context) and the persistent
 * YouTube host component. The host registers imperative controls; store actions
 * call them synchronously during user gestures so mobile browsers allow playback.
 */
export type YouTubeHostControls = {
  gesturePlay: () => boolean;
  loadAndPlay: (videoId: string, startSec?: number) => boolean;
  seek: (sec: number) => void;
  pause: () => void;
  isActiveVideo: (videoId: string) => boolean;
};

let controls: YouTubeHostControls | null = null;

export function registerYouTubeHost(next: YouTubeHostControls | null): void {
  controls = next;
}

export function youtubeHostGesturePlay(): boolean {
  return controls?.gesturePlay() ?? false;
}

export function youtubeHostLoadAndPlay(videoId: string, startSec = 0): boolean {
  return controls?.loadAndPlay(videoId, startSec) ?? false;
}

export function youtubeHostSeek(sec: number): void {
  controls?.seek(sec);
}

export function youtubeHostPause(): void {
  controls?.pause();
}

export function youtubeHostIsActiveVideo(videoId: string): boolean {
  return controls?.isActiveVideo(videoId) ?? false;
}
