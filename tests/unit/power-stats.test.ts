import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installWindow } from "./window-stub";

const STATS_KEY = "bb-plugin-power-mode:power-mode:stats";

/** Fresh modules with the store initialised, as the content script does. */
async function freshStats() {
  vi.resetModules();
  (await import("../../lib/power-store")).initPowerStore("bb-plugin-power-mode");
  return import("../../lib/power-stats");
}

let win: ReturnType<typeof installWindow>;

beforeEach(() => {
  vi.useFakeTimers();
  // Noon, so the Night Owl achievement is only unlocked when a test asks for it.
  vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
  win = installWindow();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("power-stats", () => {
  it("starts empty", async () => {
    const stats = await freshStats();
    expect(stats.getPowerStats()).toEqual(stats.EMPTY_STATS);
  });

  it("unlocks the ordnance badges from paste counters", async () => {
    const stats = await freshStats();
    stats.recordStats((s) => ({ ...s, bestPasteTier: 4, luckyDrops: 0 }));
    expect(stats.getPowerStats().unlocked.bombardier).toBeUndefined();
    stats.recordStats((s) => ({ ...s, bestPasteTier: 5, luckyDrops: 1 }));
    const unlocked = stats.getPowerStats().unlocked;
    expect(unlocked.bombardier).toBeTruthy();
    expect(unlocked["lucky-drop"]).toBeTruthy();
    expect(unlocked.doomsday).toBeUndefined();
    stats.recordStats((s) => ({ ...s, bestPasteTier: 8 }));
    expect(stats.getPowerStats().unlocked.doomsday).toBeTruthy();
    const doomsday = stats.ACHIEVEMENTS.find((a) => a.id === "doomsday")!;
    expect(doomsday.hidden).toBe(true);
    expect(doomsday.requires).toEqual(["ordnance-stats"]);
    expect(stats.ACHIEVEMENTS.filter((a) => a.requires.includes("legacy-stats"))).toHaveLength(19);
  });

  it("sanitizes the paste counters from storage", async () => {
    win.data.set(STATS_KEY, JSON.stringify({ bestPasteTier: 42, luckyDrops: -2 }));
    const stats = await freshStats();
    expect(stats.getPowerStats()).toMatchObject({ bestPasteTier: 9, luckyDrops: 0 });
  });

  it("accumulates recorded events", async () => {
    const stats = await freshStats();
    stats.recordStats((s) => ({ ...s, chars: s.chars + 3 }));
    stats.recordStats((s) => ({ ...s, chars: s.chars + 2, deletes: s.deletes + 1 }));
    expect(stats.getPowerStats()).toMatchObject({ chars: 5, deletes: 1 });
  });

  it("debounces persistence to one write per 2 seconds", async () => {
    const stats = await freshStats();
    const saved = () => win.data.get(STATS_KEY);
    // Pastes below the achievement threshold, so nothing unlocks and flushes early.
    stats.recordStats((s) => ({ ...s, pastes: 1 }));
    stats.recordStats((s) => ({ ...s, pastes: 2 }));
    expect(saved()).toBeUndefined();
    vi.advanceTimersByTime(1999);
    expect(saved()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(JSON.parse(saved()!).pastes).toBe(2);
  });

  it("flushPowerStats persists immediately and notifies subscribers", async () => {
    const stats = await freshStats();
    stats.recordStats((s) => ({ ...s, pastes: 4 }));
    const listener = vi.fn();
    stats.subscribePowerStats(listener);
    stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).pastes).toBe(4);
    expect(listener).toHaveBeenCalledTimes(1);
    stats.flushPowerStats(); // nothing dirty: no second notification
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("reloads persisted stats and sanitizes untrusted values", async () => {
    win.data.set(
      STATS_KEY,
      JSON.stringify({
        chars: 12.7,
        deletes: -3,
        pastes: "many",
        bestCombo: 40,
        themesTried: ["fire", "bogus", "neon"],
        unlocked: { "first-spark": 123, "not-real": 456, "combo-10": "yesterday" },
      }),
    );
    const stats = await freshStats();
    expect(stats.getPowerStats()).toMatchObject({
      chars: 12,
      deletes: 0,
      pastes: 0,
      bestCombo: 40,
      themesTried: ["neon", "fire"],
      unlocked: { "first-spark": 123 },
    });
  });

  it.each([["{oops"], ["null"], [""]])("treats corrupt storage %j as empty", async (raw) => {
    win.data.set(STATS_KEY, raw);
    const stats = await freshStats();
    expect(stats.getPowerStats()).toEqual(stats.EMPTY_STATS);
  });

  it("unlocks achievements once, persists them right away, and calls the unlock handler", async () => {
    const stats = await freshStats();
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    stats.recordStats((s) => ({ ...s, chars: 1, bestCombo: 10 }));
    const ids = handler.mock.calls.map(([a]) => a.id).sort();
    expect(ids).toEqual(["combo-10", "first-spark"]);
    const saved = JSON.parse(win.data.get(STATS_KEY)!);
    expect(Object.keys(saved.unlocked).sort()).toEqual(ids);
    expect(saved.unlocked["combo-10"]).toBe(Date.now());

    handler.mockClear();
    stats.recordStats((s) => ({ ...s, chars: s.chars + 1, bestCombo: 20 }));
    expect(handler).not.toHaveBeenCalled();
  });

  it("does not call a cleared unlock handler", async () => {
    const stats = await freshStats();
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    stats.setUnlockHandler(null);
    stats.recordStats((s) => ({ ...s, chars: 1 }));
    expect(handler).not.toHaveBeenCalled();
    expect(stats.getPowerStats().unlocked["first-spark"]).toBeDefined();
  });

  it("unlocks Night Owl only when typing between midnight and 4 AM", async () => {
    let stats = await freshStats();
    stats.recordStats((s) => ({ ...s, chars: 1 }));
    expect(stats.getPowerStats().unlocked["night-owl"]).toBeUndefined();

    vi.setSystemTime(new Date(2026, 0, 2, 3, 30, 0));
    win = installWindow();
    stats = await freshStats();
    stats.recordStats((s) => ({ ...s, chars: 1 }));
    expect(stats.getPowerStats().unlocked["night-owl"]).toBeUndefined();
    stats.recordStats((s) => ({ ...s, chars: 2 }), { typed: true });
    expect(stats.getPowerStats().unlocked["night-owl"]).toBeDefined();
  });

  it("unlocks Theme Tourist only after every theme was tried", async () => {
    const stats = await freshStats();
    const { THEME_IDS } = await import("../../lib/power-store");
    stats.recordStats((s) => ({ ...s, themesTried: THEME_IDS.slice(1) }));
    expect(stats.getPowerStats().unlocked["theme-tourist"]).toBeUndefined();
    stats.recordStats((s) => ({ ...s, themesTried: [...THEME_IDS] }));
    expect(stats.getPowerStats().unlocked["theme-tourist"]).toBeDefined();
  });

  it("resetPowerStats clears stats and achievements in memory and in storage", async () => {
    const stats = await freshStats();
    stats.recordStats((s) => ({ ...s, chars: 2000, bestCombo: 60 }));
    expect(Object.keys(stats.getPowerStats().unlocked).length).toBeGreaterThan(0);
    stats.resetPowerStats();
    expect(stats.getPowerStats()).toEqual(stats.EMPTY_STATS);
    expect(JSON.parse(win.data.get(STATS_KEY)!)).toEqual({ ...stats.EMPTY_STATS, epoch: expect.any(String) });
    vi.advanceTimersByTime(5000); // a pending debounced save must not resurrect old stats
    expect(JSON.parse(win.data.get(STATS_KEY)!)).toEqual({ ...stats.EMPTY_STATS, epoch: expect.any(String) });
  });

  it("keeps stats in memory when storage writes fail", async () => {
    win = installWindow({ failWrites: true, failReads: true });
    const stats = await freshStats();
    expect(() => stats.recordStats((s) => ({ ...s, chars: 7 }))).not.toThrow();
    expect(stats.getPowerStats().chars).toBe(7);
  });
  it("merges collection deltas and new ordnance fields without mutating the baseline", async () => {
    const { mergeStats, EMPTY_STATS } = await freshStats();
    const base = structuredClone(EMPTY_STATS);
    base.collection.replies = 2;
    const local = structuredClone(base), remote = structuredClone(base);
    local.luckyDrops = 2; local.clutches = 3; local.bestPasteTier = 5; local.bestPasteChain = 3;
    remote.luckyDrops = 1; remote.clutches = 2; remote.bestPasteTier = 8;
    local.collection.replies += 3; remote.collection.replies += 4;
    local.collection.biomes.neon = 60; remote.collection.biomes.neon = 50;
    local.collection.threads.one = 2; remote.collection.threads.two = 3;
    local.collection.lanterns = ["neon"]; remote.collection.lanterns = ["fire"];
    remote.collection.pin = "first-spark";
    local.unlocked["hello-copilot"] = 200; remote.unlocked["hello-copilot"] = 100;
    const merged = mergeStats(remote, local, base);
    expect(merged).toMatchObject({ luckyDrops: 3, clutches: 5, bestPasteTier: 8, bestPasteChain: 3 });
    expect(merged.collection).toMatchObject({ replies: 9, biomes: { neon: 100 }, threads: { one: 2, two: 3 },
      lanterns: ["neon", "fire"], pin: "first-spark", unlocked: { "hello-copilot": 100 } });
    expect(base.collection.replies).toBe(2);
    expect(mergeStats(merged, merged, merged)).toEqual(merged);
  });
  it("does not bring back a cleared thread map from a stale window", async () => {
    const { mergeStats, EMPTY_STATS } = await freshStats();
    const base = structuredClone(EMPTY_STATS);
    base.collection.threads = { a: 3, b: 2, c: 1 };
    const local = structuredClone(base), stored = structuredClone(base);
    stored.collection.threads = {};
    stored.collection.unlocked = { "mission-control": 1, "long-thread": 2 };
    expect(mergeStats(stored, local, base).collection.threads).toEqual({});
    // The local window unlocks the second badge: the union clears the map too.
    const half = structuredClone(base);
    half.collection.unlocked = { "mission-control": 1 };
    const done = structuredClone(half);
    done.unlocked["long-thread"] = done.collection.unlocked["long-thread"] = 5;
    done.collection.threads.a = 10;
    expect(mergeStats(half, done, half).collection.threads).toEqual({});
  });
  it("caps the merged thread map in recency order when two windows overflow it", async () => {
    const { mergeStats, EMPTY_STATS } = await freshStats();
    const ids = (n: number, from: number) => Array.from({ length: n }, (_, i) => `t${i + from}`);
    const ones = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, 1]));
    const base = structuredClone(EMPTY_STATS);
    base.collection.unlocked = { "mission-control": 1 };
    const stored = structuredClone(base), local = structuredClone(base);
    stored.collection.threads = { ...ones(ids(9, 1)), t1: 4 };
    local.collection.threads = ones(ids(8, 10));
    const merged = mergeStats(stored, local, base).collection.threads;
    expect(Object.keys(merged)).toEqual(["t1", ...ids(15, 3)]);
    expect(merged.t1).toBe(4);
    // A thread with new replies moves to the end; unchanged ones stay put.
    const again = structuredClone(base);
    again.collection.threads = { ...merged };
    const next = structuredClone(again);
    next.collection.threads.t3 = 2;
    expect(Object.keys(mergeStats(again, next, again).collection.threads)).toEqual(["t1", ...ids(14, 4), "t3"]);
  });
  it("loads with an empty thread map when both badges are unlocked, keeping every unlock", async () => {
    const threads = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`thr_${i}`, 2]));
    win.data.set(STATS_KEY, JSON.stringify({
      unlocked: { "long-thread": 50 },
      collection: { version: 1, unlocked: { "mission-control": 40, "hello-copilot": 30 }, threads },
    }));
    const stats = await freshStats();
    const loaded = stats.getPowerStats();
    expect(loaded.collection.threads).toEqual({});
    expect(loaded.collection.unlocked).toMatchObject({ "mission-control": 40, "hello-copilot": 30, "long-thread": 50 });
  });

  it("stores an empty thread map once both badges unlock and keeps it empty", async () => {
    const stats = await freshStats();
    let n = 0;
    const reply = async (thread: string) => {
      const ev = { now: ++n, wall: Date.now(), editor: "one", thread, turn: `r${n}`, theme: "neon" as const,
        quiet: false, silent: false };
      stats.recordAchievementEvent({ ...ev, type: "start" });
      stats.recordAchievementEvent({ ...ev, type: "complete", status: "completed", fresh: true, words: 20 });
      await stats.flushPowerStats();
      return JSON.parse(win.data.get(STATS_KEY)!).collection;
    };
    for (const t of ["thr_a", "thr_b"]) await reply(t);
    for (let i = 0; i < 9; i++) await reply("thr_c");
    const stored = await reply("thr_c");
    expect(stored.unlocked).toHaveProperty("mission-control");
    expect(stored.unlocked).toHaveProperty("long-thread");
    expect(stored.threads).toEqual({});
    for (const t of ["thr_d", "thr_e", "thr_f"]) expect((await reply(t)).threads).toEqual({});
  });
  it("rewrites a legacy thread map as empty on the first save when both badges are unlocked", async () => {
    const threads = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`thr_${i}`, 2]));
    win.data.set(STATS_KEY, JSON.stringify({
      unlocked: { "mission-control": 40, "long-thread": 50 },
      collection: { version: 1, unlocked: { "mission-control": 40, "long-thread": 50 }, threads },
    }));
    const stats = await freshStats();
    stats.recordStats((s) => ({ ...s, chars: s.chars + 1 }));
    await stats.flushPowerStats();
    const saved = JSON.parse(win.data.get(STATS_KEY)!);
    expect(saved.collection.threads).toEqual({});
    expect(saved.collection.unlocked).toMatchObject({ "mission-control": 40, "long-thread": 50 });
  });
  it("preserves reducer activity after repeated flushes and remote adoption", async () => {
    const stats = await freshStats();
    const event = (n: number) => stats.recordAchievementEvent({ type: "edit", now: n, wall: Date.now(),
      inserted: 10, provenance: "direct", theme: "neon", editor: "one", thread: null, quiet: false, silent: false });
    event(1);
    await stats.flushPowerStats();
    event(2);
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).collection.biomes.neon).toBe(20);
    const remote = JSON.parse(win.data.get(STATS_KEY)!);
    remote.collection.biomes.fire = 15;
    remote.collection.pin = "first-spark";
    win.data.set(STATS_KEY, JSON.stringify(remote));
    win.dispatchStorage(STATS_KEY, JSON.stringify(remote));
    expect(stats.getCollection().saved.pin).toBe("first-spark");
    event(3);
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).collection.biomes).toEqual({ neon: 30, fire: 15 });
  });

  it("does not resurrect a cleared legacy document, even without a storage event", async () => {
    win.data.set(STATS_KEY, JSON.stringify({ chars: 50, unlocked: { "first-spark": 1 } }));
    const stats = await freshStats();
    stats.recordStats(s => ({ ...s, chars: s.chars + 5 }));
    win.data.delete(STATS_KEY);
    await stats.flushPowerStats();
    expect(stats.getPowerStats().chars).toBe(0);
    expect(JSON.parse(win.data.get(STATS_KEY)!).chars).toBe(0);
  });

  it("continues flushing when a lock is granted synchronously", async () => {
    vi.stubGlobal("navigator", { locks: { request: (_: string, run: () => void) => { run(); return Promise.resolve(); } } });
    const stats = await freshStats();
    stats.recordStats(s => ({ ...s, pastes: 1 }));
    await stats.flushPowerStats();
    stats.resetPowerStats();
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).pastes).toBe(0);
  });

  it("retries a failed write without losing or double-counting activity", async () => {
    vi.stubGlobal("navigator", {});
    const stats = await freshStats();
    stats.recordStats(s => ({ ...s, pastes: 2 }));
    const setItem = window.localStorage.setItem;
    window.localStorage.setItem = () => { throw new Error("temporary quota failure"); };
    await stats.flushPowerStats();
    expect(stats.getPowerStats().pastes).toBe(2);
    window.localStorage.setItem = setItem;
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).pastes).toBe(2);
    stats.recordStats(s => ({ ...s, pastes: s.pastes + 1 }));
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).pastes).toBe(3);
  });

  it("only announces a claimed unlock after a successful write and retries reset", async () => {
    vi.stubGlobal("navigator", {});
    const stats = await freshStats();
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    const setItem = window.localStorage.setItem;
    window.localStorage.setItem = () => { throw new Error("temporary quota failure"); };
    stats.recordStats(s => ({ ...s, chars: 1 }));
    expect(handler).not.toHaveBeenCalled();
    window.localStorage.setItem = setItem;
    await stats.flushPowerStats();
    expect(handler.mock.calls.map(([a]) => a.id)).toEqual(["first-spark"]);
    await stats.flushPowerStats();
    expect(handler).toHaveBeenCalledTimes(1);
    window.localStorage.setItem = () => { throw new Error("temporary quota failure"); };
    stats.resetPowerStats();
    window.localStorage.setItem = setItem;
    await stats.flushPowerStats();
    expect(JSON.parse(win.data.get(STATS_KEY)!).chars).toBe(0);
  });

  it("Doomsday Device plus four catalog secrets unlocks Here Be Dragons on the next event, once", async () => {
    const secrets = ["doomsday", "dont-panic", "no-spoon", "plot-twist", "lucky-seven"];
    win.data.set(STATS_KEY, JSON.stringify({ unlocked: Object.fromEntries(secrets.map((id) => [id, 1])) }));
    const stats = await freshStats();
    const { availableTitles } = await import("../../lib/achievement-presentation");
    expect(stats.hiddenUnlockedIds(stats.getPowerStats().unlocked).sort()).toEqual([...secrets].sort());
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    const tick = (now: number) => stats.recordAchievementEvent({ type: "tick", now, wall: Date.now(),
      theme: "neon", editor: "one", thread: null, quiet: false, silent: false });
    tick(1);
    await stats.flushPowerStats();
    expect(stats.getPowerStats().unlocked["here-dragons"]).toBe(Date.now());
    expect(JSON.parse(win.data.get(STATS_KEY)!).unlocked["here-dragons"]).toBe(Date.now());
    expect(availableTitles(stats.getPowerStats())).toContain("Secret Cartographer");
    expect(handler.mock.calls.map(([a]) => a.id)).toEqual(["here-dragons"]);
    tick(2);
    await stats.flushPowerStats();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("re-checks Here Be Dragons when Doomsday Device unlocks from stats", async () => {
    // Bombardier (paste tier 5) is already earned, so only the hidden badges are new.
    const unlocked0 = ["dont-panic", "no-spoon", "plot-twist", "lucky-seven", "bombardier"];
    win.data.set(STATS_KEY, JSON.stringify({ bestPasteTier: 5,
      unlocked: Object.fromEntries(unlocked0.map((id) => [id, 1])) }));
    const stats = await freshStats();
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    const listener = vi.fn();
    stats.subscribePowerStats(listener);
    stats.recordStats((s) => ({ ...s, bestPasteTier: 8 }));
    vi.advanceTimersByTime(2000);
    const unlocked = stats.getPowerStats().unlocked;
    expect(unlocked.doomsday).toBeTruthy();
    expect(unlocked["here-dragons"]).toBeTruthy();
    expect(stats.getCollection().saved.unlocked["here-dragons"]).toBe(unlocked["here-dragons"]);
    expect(stats.getCollection().session.discoveries).toEqual(["doomsday", "here-dragons"]);
    expect(listener).toHaveBeenCalled();
    expect(handler.mock.calls.map(([a]) => a.id)).toEqual(["doomsday", "here-dragons"]);
    stats.recordStats((s) => ({ ...s, bestPasteTier: 9 }));
    vi.advanceTimersByTime(2000);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("does not toast Here Be Dragons when another window already stored it", async () => {
    const secrets = ["dont-panic", "no-spoon", "plot-twist", "lucky-seven"];
    win.data.set(STATS_KEY, JSON.stringify({ unlocked: Object.fromEntries(secrets.map((id) => [id, 1])) }));
    const stats = await freshStats();
    const handler = vi.fn();
    stats.setUnlockHandler(handler);
    const remote = JSON.parse(win.data.get(STATS_KEY) ?? JSON.stringify({ unlocked: {} }));
    remote.unlocked = { ...remote.unlocked, ...Object.fromEntries(secrets.map((id) => [id, 1])), doomsday: 5, "here-dragons": 5 };
    win.data.set(STATS_KEY, JSON.stringify(remote));
    stats.recordStats((s) => ({ ...s, bestPasteTier: 8 }));
    vi.advanceTimersByTime(2000);
    expect(stats.getPowerStats().unlocked["here-dragons"]).toBe(5);
    expect(handler.mock.calls.map(([a]) => a.id)).toEqual(["bombardier"]);
  });

});
