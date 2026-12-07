import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchCached, invalidateAll, peek, prefetch, seedCache, type Seed } from "@/lib/data/cache";

// The cache only stores in a browser; pretend to be one.
beforeAll(() => vi.stubGlobal("window", {}));
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => invalidateAll());

const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};

describe("read cache (stale-while-revalidate)", () => {
  it("stores a result and shares a read in flight", async () => {
    const d = deferred<number>();
    const run = vi.fn(() => d.promise);
    const a = fetchCached("k", run);
    const b = fetchCached("k", run);
    expect(run).toHaveBeenCalledTimes(1);
    d.resolve(7);
    expect(await a).toBe(7);
    expect(await b).toBe(7);
    expect(peek<number>("k")?.value).toBe(7);
  });

  it("prefetch skips a fresh result", async () => {
    await fetchCached("k", async () => 1);
    const run = vi.fn(async () => 2);
    prefetch("k", run);
    expect(run).not.toHaveBeenCalled();
  });

  it("a write clears everything, and a read that lands after it is not stored", async () => {
    await fetchCached("a", async () => 1);
    const d = deferred<number>();
    const late = fetchCached("b", () => d.promise);
    invalidateAll();
    expect(peek("a")).toBeUndefined();
    d.resolve(2);
    expect(await late).toBe(2);
    expect(peek("b")).toBeUndefined();
  });

  it("a failed refresh keeps the last good result", async () => {
    await fetchCached("k", async () => 1);
    await expect(fetchCached("k", async () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    expect(peek<number>("k")?.value).toBe(1);
  });

  it("stores nothing on the server", async () => {
    vi.unstubAllGlobals();
    await fetchCached("server", async () => 1);
    expect(peek("server")).toBeUndefined();
    vi.stubGlobal("window", {});
  });
});

describe("server seed", () => {
  const seedOf = (values: Record<string, unknown>): Seed => Promise.resolve(Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Promise.resolve({ v })])));
  const hole = (): Seed => new Promise(() => {}); // a partial prefetch's streamed promise: never fills

  it("a read uses the server's answer instead of its own", async () => {
    seedCache(seedOf({ k: 1 }));
    const run = vi.fn(async () => 2);
    expect(await fetchCached("k", run)).toBe(1);
    expect(run).not.toHaveBeenCalled();
  });

  it("a read waiting on a seed that never fills moves to the newer seed (prefetched shell → real response)", async () => {
    seedCache(hole());
    const run = vi.fn(async () => 2);
    const read = fetchCached("k", run);
    seedCache(seedOf({ k: 3 }));
    expect(await read).toBe(3);
    expect(run).not.toHaveBeenCalled();
  });

  it("a write releases a read waiting on a seed: it reads itself", async () => {
    seedCache(hole());
    const read = fetchCached("k", async () => 2);
    invalidateAll();
    expect(await read).toBe(2);
  });

  it("a seed that never answers is given up after 5 s", async () => {
    vi.useFakeTimers();
    try {
      seedCache(hole());
      const read = fetchCached("k", async () => 2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await read).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
