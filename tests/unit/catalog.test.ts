import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('dj catalog data', () => {
  const p = path.resolve(process.cwd(), 'public/catalog/dj-catalog.v1.json');
  const doc = JSON.parse(fs.readFileSync(p, 'utf8'));

  it('has required source/provenance metadata', () => {
    expect(doc.schema_version).toBe(1);
    expect(doc.catalog_id).toBe('vispr-dj-catalog');
    expect(doc.source?.name).toContain('naux-party');
    expect(doc.source?.retrieved_at).toBe('2026-12-25');
    expect(String(doc.source?.license || '').toLowerCase()).toContain('no license');
  });

  it('contains valid unique set IDs and track IDs', () => {
    const setIds = Object.keys(doc.sets || {});
    expect(setIds.length).toBeGreaterThan(0);
    expect(new Set(setIds).size).toBe(setIds.length);
    for (const id of setIds) expect(id).toMatch(/^[a-z0-9][a-z0-9-]{1,80}$/);

    const seenSong = new Set<string>();
    let tracks = 0;
    for (const [setId, list] of Object.entries<any>(doc.sets || {})) {
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBeGreaterThan(0);
      const seenInSet = new Set<string>();
      for (const t of list) {
        tracks++;
        expect(typeof t.song_id).toBe('string');
        expect(t.song_id).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]{1,140}$/);
        expect(seenInSet.has(t.song_id)).toBe(false);
        seenInSet.add(t.song_id);
        seenSong.add(t.song_id);
        expect(typeof t.title).toBe('string');
        expect(t.title.trim().length).toBeGreaterThan(0);
        expect(typeof t.artist).toBe('string');
        expect(t.youtube_id).toMatch(/^[A-Za-z0-9_-]{11}$/);
        expect(Array.isArray(t.youtube_ids)).toBe(true);
        expect(t.youtube_ids).toContain(t.youtube_id);
        expect(Number.isInteger(t.duration_sec)).toBe(true);
        expect(t.duration_sec).toBeGreaterThan(0);
        expect(t.entry_sec).toBeGreaterThanOrEqual(0);
        expect(t.exit_sec).toBeGreaterThanOrEqual(0);
        expect(t.exit_sec).toBeLessThanOrEqual(t.duration_sec);
        if (t.exit_sec > 0) expect(t.exit_sec).toBeGreaterThan(t.entry_sec);
        expect(typeof t.play_full).toBe('boolean');
        expect(Number.isInteger(t.energy)).toBe(true);
        expect(t.energy).toBeGreaterThanOrEqual(0);
        expect(t.energy).toBeLessThanOrEqual(10);
        expect(['string', 'undefined']).toContain(typeof t.language);
      }
      expect(seenInSet.size).toBe(list.length);
      // sanity: no "all in one" style whitespace ids
      expect(setId).not.toContain(' ');
    }
    expect(tracks).toBeGreaterThan(400);
    expect(seenSong.size).toBeGreaterThan(300);
  });

  it('includes researched Christmas and New Year party sets with full-song placeholders', () => {
    for (const setId of ['christmas-party', 'new-year-party']) {
      const list = doc.sets[setId];
      expect(Array.isArray(list)).toBe(true);
      expect(list.length).toBeGreaterThanOrEqual(14);
      for (const t of list) {
        expect(t.subtype).toBe(setId === 'christmas-party' ? 'christmas' : 'new-year');
        expect(t.play_full).toBe(true);
        expect(t.entry_sec).toBe(0);
        expect(t.exit_sec).toBe(0);
      }
    }
    expect(doc.sets['christmas-party'].map((t: { title: string }) => t.title)).toContain('All I Want for Christmas Is You');
    expect(doc.sets['new-year-party'].map((t: { title: string }) => t.title)).toEqual(
      expect.arrayContaining(['Happy New Year', 'The Final Countdown', 'Auld Lang Syne']),
    );
  });
});
