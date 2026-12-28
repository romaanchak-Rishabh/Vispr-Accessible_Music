// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildDemoTracks } from "../../src/lib/demoLibrary";
import { buildTasteProfile, getEmbeddingStatus, getRecommendations, getSmartRecommendations } from "../../src/lib/recommender";

const tracks = buildDemoTracks(1_700_000_000_000);

describe("buildTasteProfile", () => {
  it("normalises affinity by total plays and adds recency, playlist and favourite signals", () => {
    const slow = tracks.find((t) => t.id === "demo-derniere-danse")!;
    const taste = buildTasteProfile(
      tracks,
      { "demo-high-rated-gabru": 3, "demo-kesariya": 1 },
      [slow],
      [{ trackIds: ["demo-experience", "demo-derniere-danse"] }],
      new Set(["demo-high-rated-gabru"]),
    );
    expect(taste.artistScores.get("guru randhawa")).toBeCloseTo(0.75, 6);
    expect(taste.artistScores.get("arijit singh")).toBeCloseTo(0.25, 6);
    expect(taste.favourites.has("demo-high-rated-gabru")).toBe(true);
    expect(taste.recentlyPlayed.has("demo-derniere-danse")).toBe(true);
  });
});

describe("getRecommendations", () => {
  it("returns [] for an empty library", () => {
    expect(getRecommendations([], {}, [], [], new Set())).toEqual([]);
  });

  it("falls back to starter picks with reasons when there is no play history", () => {
    const recs = getRecommendations(tracks, {}, [], [{ trackIds: ["demo-experience", "demo-derniere-danse"] }], new Set(["demo-high-rated-gabru"]), tracks.length, 1);
    expect(recs).toHaveLength(tracks.length);
    expect(new Set(recs.map((r) => r.track.id)).size).toBe(tracks.length);
    const byId = Object.fromEntries(recs.map((r) => [r.track.id, r]));
    expect(byId["demo-high-rated-gabru"].reasons).toContain("In your favourites");
    expect(byId["demo-experience"].reasons).toContain("Saved in a playlist");
    expect(recs.some((r) => r.reasons.includes("Recently added"))).toBe(true);
  });

  it("respects the requested count in starter mode", () => {
    const recs = getRecommendations(tracks, {}, [], [], new Set(), 3);
    expect(recs).toHaveLength(3);
  });

  it("ranks a heavily played + favourited track first with grounded reasons", () => {
    const recs = getRecommendations(tracks, { "demo-high-rated-gabru": 10 }, [], [], new Set(["demo-high-rated-gabru"]), tracks.length, 12345);
    expect(recs[0].track.id).toBe("demo-high-rated-gabru");
    expect(recs[0].reasons).toEqual(expect.arrayContaining(["You listen to Guru Randhawa", "Favourited"]));
    expect(recs[0].score).toBeGreaterThan(recs[1].score);
  });

  it("adds a Favourited reason and boosts favourites over identical non-favourites", () => {
    const base = tracks.find((t) => t.id === "demo-derniere-danse")!;
    const twin = { ...base, id: "twin", title: "Twin", favouritedAt: undefined };
    const fav = { ...base, id: "fav", title: "Fav" };
    const recs = getRecommendations([fav, twin], { fav: 4, twin: 4 }, [], [], new Set(["fav"]), 2, 7);
    expect(recs[0].track.id).toBe("fav");
    expect(recs[0].reasons).toContain("Favourited");
  });

  it("is deterministic for a fixed seed and track set", () => {
    const args = [tracks, { "demo-dynamite": 6 }, [], [], new Set(["demo-dynamite"]), tracks.length, 99] as const;
    expect(getRecommendations(...args)).toEqual(getRecommendations(...args));
  });

  it("penalises recently played tracks relative to an identical fresh track", () => {
    const base = tracks.find((t) => t.id === "demo-derniere-danse")!;
    const recent = { ...base, id: "recent", title: "Recent" };
    const fresh = { ...base, id: "fresh", title: "Fresh" };
    const recs = getRecommendations([recent, fresh], { recent: 3, fresh: 3 }, [recent], [], new Set(), 2, 5);
    expect(recs[0].track.id).toBe("fresh");
  });
});

describe("getSmartRecommendations", () => {
  it("returns [] for an empty library without touching embeddings", async () => {
    await expect(getSmartRecommendations([], {}, [], [], new Set())).resolves.toEqual([]);
  });
  it("reports embedding status as unavailable until the TF.js model is loaded", () => {
    expect(getEmbeddingStatus()).toBe("unavailable");
  });
});