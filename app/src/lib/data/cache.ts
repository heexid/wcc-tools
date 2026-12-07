// In-memory read cache for the browser (stale-while-revalidate). A screen opens on the last result it saw for a
// query — no skeleton when coming back — and refreshes it in the background. Any write, sign-in or sign-out
// clears everything, so a screen never shows data from before the user's own change (or another user's data).
// Lives only in this tab's memory: a reload starts empty. On the server nothing is stored (one module serves
// every request there).
//
// Server seed (DATA_SOURCE=supabase): the server can start a screen's first reads itself and stream them with the
// page (seedCache). A read for a seeded key then waits for the server's answer instead of making its own request;
// a key the server didn't read, a failed server read, or a seed older than SEED_TTL_MS reads as usual.
// A seed can be a hole that never fills: on a client navigation Next first renders the route from its partial
// prefetch (the layout's streamed promise has no data there), then from the real response, which brings a new seed.
// So a waiting read moves to the newer seed when one arrives, stops waiting after a write, and never waits longer
// than SEED_WAIT_MS (it then reads itself). Without this, a return to /bookings after an edit kept the old rows.

type Entry = { value?: { v: unknown }; at: number; pending?: Promise<unknown> };

const MAX_ENTRIES = 100;
const entries = new Map<string, Entry>();
// Every entry belongs to the account it was read for (one account = one workspace): another account never sees it.
let scope: () => string = () => "";
/** Set once by the data source: the signed-in account. */
export function setCacheScope(f: () => string) {
  scope = f;
}
const scoped = (key: string) => `${scope()}|${key}`;
let generation = 0;
const inBrowser = () => typeof window !== "undefined";

/** What the server streams: per key, its result ({ v }) or null when that read failed there. */
export type Seed = Promise<Record<string, Promise<{ v: unknown } | null>> | null>;
const SEED_TTL_MS = 30_000;
const SEED_WAIT_MS = 5_000;
type SeedState = { values: Seed; taken: Set<string>; at: number; gen: number; scope: string; replaced: Promise<void>; replace: () => void };
let seed: SeedState | null = null;
const seen = new WeakSet<object>();

/** Retire the current seed: reads still waiting on it stop waiting (they try the next seed, or read themselves). */
function setSeed(next: SeedState | null) {
  seed?.replace();
  seed = next;
}

/** Register the server's streamed reads (call while rendering, before the screen's effects run). Idempotent per
 *  seed: a re-render with the same one does nothing, a new server render brings a new one. */
export function seedCache(values: Seed | null | undefined) {
  if (!values || !inBrowser() || seen.has(values)) return;
  seen.add(values);
  let replace = () => {};
  const replaced = new Promise<void>((r) => (replace = r));
  setSeed({ values, taken: new Set(), at: Date.now(), gen: generation, scope: scope(), replaced, replace });
}

const REPLACED = Symbol("replaced");
const TIMED_OUT = Symbol("timed out");

/** The server's answer for `key` if it streamed one (each key is used once), else `run()`. */
async function fromSeed<T>(key: string, run: () => Promise<T>): Promise<T> {
  const s = seed;
  if (!s || s.gen !== generation || s.scope !== scope() || s.taken.has(key) || Date.now() - s.at > SEED_TTL_MS) return run();
  s.taken.add(key);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = s.values.then((values) => values?.[key] ?? null);
    const timeout = new Promise<typeof TIMED_OUT>((r) => (timer = setTimeout(() => r(TIMED_OUT), SEED_WAIT_MS)));
    const hit = await Promise.race([answer, s.replaced.then(() => REPLACED), timeout]);
    if (hit === REPLACED) return fromSeed(key, run);
    if (hit && typeof hit === "object") return hit.v as T;
  } catch {
  } finally {
    clearTimeout(timer);
  }
  return run();
}

/** The cached result for `key`, or undefined when there is none. */
export function peek<T>(key: string): { value: T; at: number } | undefined {
  const e = entries.get(scoped(key));
  return e?.value ? { value: e.value.v as T, at: e.at } : undefined;
}

/** Run `run` for `key` and cache its result. A read already in flight for the same key is shared (a hover
 *  prefetch and the click that follows make one request). A result that lands after a write is not stored. */
export function fetchCached<T>(key: string, run: () => Promise<T>): Promise<T> {
  if (!inBrowser()) return run();
  const id = scoped(key); // the account at the start: its result is stored for it, whoever is signed in when it lands
  const existing = entries.get(id);
  if (existing?.pending) return existing.pending as Promise<T>;
  const gen = generation;
  const pending = fromSeed(key, run).then(
    (v) => {
      if (gen === generation) store(id, { value: { v }, at: Date.now() });
      return v;
    },
    (e) => {
      const cur = entries.get(id);
      if (gen === generation && cur?.pending === pending) {
        if (cur.value) store(id, { value: cur.value, at: cur.at });
        else entries.delete(id);
      }
      throw e;
    },
  );
  store(id, { ...existing, at: existing?.at ?? 0, pending });
  return pending;
}

/** Warm the cache for `key` unless it already holds a result younger than `freshMs` (or a read is in flight). */
export function prefetch<T>(key: string, run: () => Promise<T>, freshMs = 30_000) {
  if (!inBrowser()) return;
  const e = entries.get(scoped(key));
  if (e?.pending || (e?.value && Date.now() - e.at < freshMs)) return;
  fetchCached(key, run).catch(() => {});
}

/** Drop every cached result (after a write, sign-in or sign-out). Reads in flight finish but are not stored. */
export function invalidateAll() {
  entries.clear();
  generation++;
  setSeed(null);
}

function store(key: string, e: Entry) {
  entries.delete(key); // re-insert so Map order is least → most recently written
  entries.set(key, e);
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!);
}
