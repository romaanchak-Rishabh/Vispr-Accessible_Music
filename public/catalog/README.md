# DJ catalog (repo-owned)

This folder contains the curated DJ catalog used by Vispr.

## Files
- `dj-catalog.v1.json` — versioned catalog data (factual metadata only; no audio files).
- `SOURCE.md` — provenance, retrieval date, and license/permission notes.
- `curated-playlists.json` — separate curated playlist data used by the playlist download flow.

## Maintainer workflow
1. Edit `public/catalog/dj-catalog.v1.json`.
2. Keep `song_id` stable (do not rename IDs used by clients).
3. Keep only permitted factual fields. Do not add copied artwork, descriptions, or source prose.
4. Validate:

```bash
npm run catalog:validate
```

Validation checks schema/version/source metadata, set IDs, required fields, duplicate/invalid IDs, YouTube ID format, duration/entry/exit bounds, energy ranges, and single-song rules (duration <= 600s and no compilation/playlist/jukebox/mashup-style titles). The catalog no longer contains the removed hour-long `all-in-one` compilation set; each entry is an individual song.

## Playback
The catalog stores YouTube video IDs only. Vispr plays them via the official YouTube embed/player (visible). There is no audio extraction/download in the YouTube embed path.
