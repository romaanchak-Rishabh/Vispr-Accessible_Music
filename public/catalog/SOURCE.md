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
- Long multi-song compilation/jukebox/mashup videos (all 49 entries over 600s, which made up the `all-in-one` set) were removed so every playlist entry is an individual song rather than one video containing many songs.

If the upstream licensing becomes clear, update this file and the catalog metadata accordingly.

## YouTube playback

The catalog stores YouTube video IDs only (no audio files). Playback uses the official YouTube embed/player in the Vispr UI. See project README/docs for playback limitations.
