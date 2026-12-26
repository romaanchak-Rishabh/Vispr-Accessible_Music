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

const LANGS = [
  'english', 'hindi', 'punjabi', 'tamil', 'telugu', 'malayalam', 'kannada', 'marathi',
  'gujarati', 'bhojpuri', 'haryanvi', 'bengali', 'urdu', 'spanish', 'korean',
  'japanese', 'french', 'german', 'arabic', 'portuguese',
];
const LANG_ALT = [...LANGS].sort((a, b) => b.length - a.length).join('|');
const LANGUAGE_TOKEN_RE = new RegExp(`\\b(${LANG_ALT})\\b`, 'gi');
const LANGUAGE_STRIP_RE = new RegExp(
  `(?:\\b(?:mostly|mainly|largely|primarily|majority(?:\\s+of)?|most|more|only|just|some|fewer|few|a\\s+few|a\\s+little|little|bit|less|mix(?:\\s+of)?|blend(?:\\s+of)?|combination(?:\\s+of)?|with|and|but|or|in)\\b[\\s,;/&-]*)*\\b(?:${LANG_ALT})\\b`,
  'gi',
);
const HIGH_LANGUAGE_MODIFIER_RE = /\b(?:mostly|mainly|largely|primarily|majority(?:\s+of)?|most|more|only)\b/gi;
const LOW_LANGUAGE_MODIFIER_RE = /\b(?:fewer|few|a\s+few|some|a\s+little|little|bit|less)\b/gi;

interface LanguagePreference {
  language: string;
  weight: number;
  index: number;
}

function parseLanguagePreferences(text: string): LanguagePreference[] {
  const found = new Map<string, LanguagePreference>();
  LANGUAGE_TOKEN_RE.lastIndex = 0;
  let prevEnd = 0;
  let match: RegExpExecArray | null;
  while ((match = LANGUAGE_TOKEN_RE.exec(text)) !== null) {
    const language = match[1].toLowerCase();
    const prefix = text.slice(prevEnd, match.index);
    const clause = prefix.split(/[.,;!?]/).pop() || '';
    let weight = 2;
    let best = -1;
    for (const [re, candidateWeight] of [
      [HIGH_LANGUAGE_MODIFIER_RE, 3],
      [LOW_LANGUAGE_MODIFIER_RE, 1],
    ] as Array<[RegExp, number]>) {
      re.lastIndex = 0;
      let mod: RegExpExecArray | null;
      while ((mod = re.exec(clause)) !== null) {
        if (mod.index > best) {
          best = mod.index;
          weight = candidateWeight;
        }
      }
    }
    prevEnd = match.index + match[0].length;
    const existing = found.get(language);
    if (existing) existing.weight = Math.max(existing.weight, weight);
    else found.set(language, { language, weight, index: match.index });
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

function stripLanguagePreferences(text: string): string {
  return text.replace(LANGUAGE_STRIP_RE, ' ');
}

function buildSearchQuery(raw: string): string {
  const cleaned = stripLanguagePreferences(raw)
    .replace(
      /^(?:(?:please|hey|can you|could you|i want|i need|i'd like|make|build|create|plan|play|give|find|search for|show|need|want)\b[\s,:-]*(?:(?:me|us|a|an|the|some|my|playlist|set|dj|mix|of|for)\b[\s,:-]*)*)+/i,
      '',
    )
    .replace(/\b(?:please|for me|me|my|playlist|dj|set|some)\b/gi, ' ')
    .replace(/\b(?:a|an|the)\b/gi, ' ')
    .replace(/[^a-z0-9\u0900-\u0BFF'\s&-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}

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

  const languagePrefs = parseLanguagePreferences(raw);
  const language =
    (languagePrefs.length
      ? [...languagePrefs].sort((a, b) => b.weight - a.weight || a.index - b.index)[0].language
      : null) ?? (/(christmas|xmas|santa|jingle)/.test(lower) ? 'English' : null);
  const mood = MOODS.find(([k]) => lower.includes(k))?.[1] ?? null;
  const energy = (/(high energy|energetic|hype|party|dance|workout|gym)/.test(lower) ? 'high' : (/(slow|calm|chill|mellow|soft|lofi|sleep|study|focus)/.test(lower) ? 'low' : null));
  const familiarity = (/(familiar|known|my library|favorites|favourites|heard before)/.test(lower) ? 'familiar' : (/(new|fresh|discover|unheard|latest)/.test(lower) ? 'new' : null));
  const minMatch = lower.match(/(\d{1,3})\s*(min|mins|minute|minutes)/);
  const target_minutes = minMatch ? Math.max(5, Math.min(180, Number(minMatch[1]))) : null;

  const wantsRecent = /(last week|this week|past week|new release|new releases|newly released|just dropped|today|now)/.test(lower);
  const wantsExternal = EXTERNAL_HINTS.some((k) => lower.includes(k));
  const recency: 'week' | 'month' | null = wantsRecent ? 'week' : (/(this month|recent|latest|trending|top hits|chart)/.test(lower) ? 'month' : null);

  const searchQuery = buildSearchQuery(raw);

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
