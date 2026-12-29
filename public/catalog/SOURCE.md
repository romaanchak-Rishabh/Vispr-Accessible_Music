# Curated DJ catalog source/provenance

This folder contains Vispr's repo-owned DJ/catalog data.

## `dj-catalog.v1.json`

- **Source repository:** https://github.com/aareeray/naux-party
- **Source file:** `data/catalog.json` (fetched from the public GitHub raw URL)
- **Retrieved:** 2026-12-25
- **Source license:** No `LICENSE` file was present in the source repository at retrieval time, and GitHub API reported `license: null`.

## Reuse decision (important)

Because the source license/permission is unclear:

- We keep **factual metadata fields only** needed for interoperability: stable song IDs, song titles, artist names, YouTube video IDs, durations, hook entry/exit timestamps, language/subtype/era/energy, and simple functional tags/style fields where present.
- We **do not copy** source repository code, artwork, marketing copy, or other expressive prose.
- Set labels/descriptions shown in Vispr are generated/owned by Vispr code (`src/lib/curatedCatalog.ts`), not copied from the source.
- Large derived analysis blobs not used by Vispr (e.g. `heat`) and uncertain flags were removed during normalization.
- Long videos (for example bhajans/devotional songs and other single tracks over 10 minutes) are retained; duration alone is not treated as proof of a compilation.

If the upstream licensing becomes clear, update this file and the catalog metadata accordingly.

## Holiday party sets (researched separately)

- **Sets:** `christmas-party` and `new-year-party` (offered under DJ → Party).
- **Added:** 2026-12-29.
- **Research basis:** public popularity rankings and seasonal party playlists (Billboard Holiday 100 / Greatest of All Time Holiday 100, and public New Year's Eve party playlists from Apple Music, Spotify and DJ/event guides).
- **Data kept:** factual metadata only — song title, artist, official YouTube video ID, video duration, energy/tags, and 0/0 placeholder hooks with `play_full: true`. Hooks will be curated separately with Gemini.
- **YouTube sources:** official artist/VEVO/label uploads, verified through YouTube oEmbed metadata at addition time.

## YouTube playback

The catalog stores YouTube video IDs only (no audio files). Playback uses the official YouTube embed/player in the Vispr UI. See project README/docs for playback limitations.
