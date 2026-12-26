export type DjIntent = {
  valid: boolean;
  reason: string | null;
  normalizedRequest: string;
  needsExternalSearch: boolean;
  searchQuery: string;
  recency: 'week' | 'month' | null;
  constraints: {
    mood: string | null;
    language: string | null;
    energy: string | null;
    familiarity: string | null;
    target_minutes: number | null;
  };
};

const LANGS = ['hindi', 'punjabi', 'english', 'tamil', 'telugu', 'malayalam', 'kannada', 'marathi', 'gujarati', 'bhojpuri', 'haryanvi', 'spanish', 'korean'];
const MOODS: Array<[string, string]> = [
  ['party', 'party'], ['dance', 'dance'], ['workout', 'workout'], ['gym', 'workout'], ['chill', 'chill'], ['calm', 'calm'],
  ['sad', 'sad'], ['romantic', 'romantic'], ['love', 'romantic'], ['focus', 'focus'], ['study', 'focus'], ['sleep', 'calm'],
  ['road trip', 'road-trip'], ['drive', 'drive'], ['devotional', 'devotional'], ['lofi', 'lofi'], ['christmas', 'christmas'],
  ['xmas', 'christmas'], ['holiday', 'holiday'],
];

const EXTERNAL_HINTS = [
  'last week', 'this week', 'past week', 'new release', 'new releases', 'newly released', 'latest', 'trending', 'just dropped', 'recent', 'this month',
  'youtube', 'internet', 'online', 'search for', 'find songs', 'find song',
  'christmas', 'xmas', 'santa', 'jingle bell', 'new year', 'valentine', 'halloween', 'easter', 'holi', 'diwali', 'navratri', 'eid',
  'top 10', 'top hits', 'billboard', 'viral', 'chart', 'today', 'now',
];

export function parseDjIntent(input: string): DjIntent {
  const raw = (input || '').replace(/\s+/g, ' ').trim();
  const lower = raw.toLowerCase();
  const normalizedRequest = raw.slice(0, 280);

  if (!raw) return { valid: false, reason: 'Type what kind of set you want (mood, language, artist, era, or activity).', normalizedRequest, needsExternalSearch: false, searchQuery: '', recency: null, constraints: { mood: null, language: null, energy: null, familiarity: null, target_minutes: null } };
  if (raw.length < 3) return { valid: false, reason: 'Request is too short. Try "Hindi party 30 minutes" or "Christmas songs".', normalizedRequest, needsExternalSearch: false, searchQuery: raw, recency: null, constraints: { mood: null, language: null, energy: null, familiarity: null, target_minutes: null } };
  if (!/[a-z0-9\u0900-\u0BFF]/i.test(raw)) return { valid: false, reason: 'Please describe the music you want in words.', normalizedRequest, needsExternalSearch: false, searchQuery: '', recency: null, constraints: { mood: null, language: null, energy: null, familiarity: null, target_minutes: null } };

  const language = LANGS.find((l) => lower.includes(l)) ?? (/(christmas|xmas|santa|jingle)/.test(lower) ? 'English' : null);
  const mood = MOODS.find(([k]) => lower.includes(k))?.[1] ?? null;
  const energy = (/(high energy|energetic|hype|party|dance|workout|gym)/.test(lower) ? 'high' : (/(slow|calm|chill|mellow|soft|lofi|sleep|study|focus)/.test(lower) ? 'low' : null));
  const familiarity = (/(familiar|known|my library|favorites|favourites|heard before)/.test(lower) ? 'familiar' : (/(new|fresh|discover|unheard|latest)/.test(lower) ? 'new' : null));
  const minMatch = lower.match(/(\d{1,3})\s*(min|mins|minute|minutes)/);
  const target_minutes = minMatch ? Math.max(5, Math.min(180, Number(minMatch[1]))) : null;

  const wantsRecent = /(last week|this week|past week|new release|new releases|newly released|just dropped|today|now)/.test(lower);
  const wantsExternal = EXTERNAL_HINTS.some((k) => lower.includes(k));
  const recency: 'week' | 'month' | null = wantsRecent ? 'week' : (/(this month|recent|latest|trending|top hits|chart)/.test(lower) ? 'month' : null);

  const searchQuery = raw
    .replace(/\b(make|build|create|plan|a|an|the|set|playlist|dj|mix|please|for me|songs?|tracks?|music|some)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || raw.slice(0, 120);

  return {
    valid: true,
    reason: null,
    normalizedRequest,
    needsExternalSearch: wantsExternal,
    searchQuery,
    recency,
    constraints: { mood, language, energy, familiarity, target_minutes },
  };
}
