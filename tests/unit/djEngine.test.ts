// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildDemoTracks } from "../../src/lib/demoLibrary";
import { DEFAULT_DJ_CONTROLS, DJ_CATEGORIES, buildCandidates, buildDjTaste, energyForCategory, energyLabel, generateDjSet, inferTrackEnergy, sequenceCandidates, type DjCategoryId, type DjContext, type DjControls } from "../../src/lib/djEngine";
import type { Track } from "../../src/types";

const tracks = buildDemoTracks(1_700_000_000_000);
const category = (id: DjCategoryId) => DJ_CATEGORIES.find((c) => c.id === id)!;
const emptyContext = (): DjContext => ({ playCounts: {}, recentlyPlayed: [], playlists: [] });
const controls = (patch: Partial<DjControls> = {}): DjControls => ({ ...DEFAULT_DJ_CONTROLS, ...patch });
const byId = (id: string) => tracks.find((t) => t.id === id)!;

describe("DJ energy helpers", () => {
  it("infers higher energy for party/upbeat tracks than calm ones", () => {
    for (const t of tracks) {
      const e = inferTrackEnergy(t);
      expect(e).toBeGreaterThanOrEqual(5);
      expect(e).toBeLessThanOrEqual(98);
    }
    expect(inferTrackEnergy(byId("demo-high-rated-gabru"))).toBeGreaterThan(inferTrackEnergy(byId("demo-experience")));
    expect(inferTrackEnergy(byId("demo-dynamite"))).toBeGreaterThan(inferTrackEnergy(byId("demo-derniere-danse")));
  });
  it("labels energy bands", () => {
    expect(energyLabel(98)).toBe("high energy");
    expect(energyLabel(73)).toBe("mid-high energy");
    expect(energyLabel(54)).toBe("mid energy");
    expect(energyLabel(39)).toBe("low energy");
  });
  it("maps categories and energy filters to target energy", () => {
    expect(energyForCategory(category("party"), null)).toBe(76);
    expect(energyForCategory(category("sleep"), null)).toBe(20);
    expect(energyForCategory(category("party"), { kind: "energy", value: "high", label: "High" })).toBe(82);
  });
});

describe("buildDjTaste", () => {
  it("normalises play counts into artist/genre/era affinity and collects signals", () => {
    const context: DjContext = { playCounts: { "demo-high-rated-gabru": 3, "demo-kesariya": 1 }, recentlyPlayed: [byId("demo-derniere-danse")], playlists: [{ id: "pl", name: "P", createdAt: 1, trackIds: ["demo-experience", "demo-derniere-danse"] }] };
    const taste = buildDjTaste(tracks, context);
    expect(taste.artistAffinity.get("guru randhawa")).toBeCloseTo(0.75, 6);
    expect(taste.artistAffinity.get("arijit singh")).toBeCloseTo(0.25, 6);
    expect(taste.favourites.has("demo-kesariya")).toBe(true);
    expect(taste.favourites.has("demo-heat-waves")).toBe(true);
    expect(taste.recent.has("demo-derniere-danse")).toBe(true);
  });
  it("returns empty maps for an empty library", () => {
    const taste = buildDjTaste([], emptyContext());
    expect(taste.artistAffinity.size).toBe(0);
    expect(taste.genreAffinity.size).toBe(0);
  });
});

describe("buildCandidates", () => {
  it("returns nothing with an honest reason for an empty library", () => {
    const res = buildCandidates([], category("party"), null, null, controls(), emptyContext());
    expect(res.candidates).toEqual([]);
    expect(res.insufficientReason).toMatch(/library is empty/i);
  });
  it("ranks party tracks and returns candidates sorted by final score", () => {
    const res = buildCandidates(tracks, category("party"), null, null, controls(), emptyContext());
    expect(res.insufficientReason).toBeUndefined();
    const ids = res.candidates.map((c) => c.track.id);
    expect(ids).toEqual(expect.arrayContaining(["demo-high-rated-gabru", "demo-dynamite", "demo-despacito"]));
    for (let i = 1; i < res.candidates.length; i++) expect(res.candidates[i - 1].finalScore).toBeGreaterThanOrEqual(res.candidates[i].finalScore);
  });
  it("filters excluded track ids and artists case-insensitively", () => {
    const res = buildCandidates(tracks, category("party"), null, null, controls({ excludedTrackIds: ["demo-dynamite"], excludedArtists: ["GURU RANDHAWA"] }), emptyContext());
    const ids = res.candidates.map((x) => x.track.id);
    expect(ids).not.toContain("demo-dynamite");
    expect(ids).not.toContain("demo-high-rated-gabru");
  });
  it("applies hard language and genre filters with reasons", () => {
    const hindi = buildCandidates(tracks, category("drive"), { kind: "language", value: "hindi", label: "Hindi" }, null, controls(), emptyContext());
    expect(hindi.candidates.map((c) => c.track.id)).toEqual(["demo-kesariya"]);
    const punjabi = buildCandidates(tracks, category("party"), { kind: "genre", value: "punjabi", label: "Punjabi" }, null, controls(), emptyContext());
    expect(punjabi.candidates.map((c) => c.track.id)).toEqual(["demo-high-rated-gabru"]);
    const missingLang = buildCandidates(tracks, category("party"), { kind: "language", value: "klingon", label: "Klingon" }, null, controls(), emptyContext());
    expect(missingLang.candidates).toEqual([]);
  });
  it("never hard-excludes tracks for an energy preference, only re-scores them", () => {
    const high = buildCandidates(tracks, category("chill"), { kind: "energy", value: "high", label: "High" }, null, controls(), emptyContext());
    const low = buildCandidates(tracks, category("chill"), { kind: "energy", value: "low", label: "Low" }, null, controls(), emptyContext());
    expect(high.candidates).toHaveLength(tracks.length);
    expect(low.candidates).toHaveLength(tracks.length);
    const lowById = new Map(low.candidates.map((c) => [c.track.id, c.finalScore]));
    expect(high.candidates.some((c) => Math.abs(c.finalScore - (lowById.get(c.track.id) ?? 0)) > 0.5)).toBe(true);
  });
  it("seeds from a track", () => {
    const res = buildCandidates(tracks, category("party"), null, { kind: "track", id: "demo-kesariya", label: "Kesariya" }, controls(), emptyContext());
    expect(res.seedTrack?.id).toBe("demo-kesariya");
    expect(res.candidates[0].track.id).toBe("demo-kesariya");
  });
  it("seeds from an artist (only that artist, case-insensitive)", () => {
    const res = buildCandidates(tracks, category("party"), null, { kind: "artist", id: "artist:bts", label: "BTS" }, controls(), emptyContext());
    expect(res.candidates.map((c) => c.track.id)).toEqual(["demo-dynamite"]);
  });
  it("seeds from a playlist (only playlist tracks, plus locked tracks)", () => {
    const context = emptyContext();
    context.playlists = [{ id: "pl-1", name: "Calm", createdAt: 1, trackIds: ["demo-experience", "demo-derniere-danse", "demo-lemon"] }];
    const res = buildCandidates(tracks, category("chill"), null, { kind: "playlist", id: "pl-1", label: "Calm" }, controls(), context);
    expect(res.candidates.map((c) => c.track.id).sort()).toEqual(["demo-derniere-danse", "demo-experience", "demo-lemon"]);
  });
});

describe("sequenceCandidates", () => {
  it("always includes locked tracks", () => {
    const res = buildCandidates(tracks, category("party"), null, null, controls(), emptyContext());
    const ordered = sequenceCandidates(res.candidates, category("party"), controls({ targetLength: 4, lockedTrackIds: ["demo-experience"] }), ["demo-experience"]);
    expect(ordered).toHaveLength(4);
    expect(ordered.map((x) => x.track.id)).toContain("demo-experience");
  });
});

describe("generateDjSet", () => {
  it("honours locks and filters", () => {
    const c = controls({ targetLength: 4, lockedTrackIds: ["demo-experience"], excludedTrackIds: ["demo-dynamite"], excludedArtists: ["Guru Randhawa"] });
    const { result } = generateDjSet(tracks, category("party"), { kind: "language", value: "hindi", label: "Hindi" }, null, c, emptyContext());
    expect(result.trackIds).toContain("demo-experience");
    expect(result.trackIds).not.toContain("demo-dynamite");
    expect(result.trackIds).not.toContain("demo-high-rated-gabru");
  });
  it("includes a seed track and reports reasons", () => {
    const seed = { kind: "track" as const, id: "demo-kesariya", label: "Kesariya" };
    const { result } = generateDjSet(tracks, category("party"), null, seed, controls({ targetLength: 4 }), emptyContext());
    expect(result.trackIds).toContain("demo-kesariya");
    expect(result.reasons["demo-kesariya"]).toBeTruthy();
  });
});