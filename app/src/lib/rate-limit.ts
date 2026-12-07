// Fixed-window counters for the open sign-up (ORGANIZATION-SETUP-PLAN D12): workspace creation and the email check
// per client IP. In memory, per server instance: on Vercel every instance counts on its own, so this slows a script
// down rather than stopping a determined one. Supabase Auth's own sign-in limits still apply on top. A shared store
// (a table, or Upstash) replaces it if abuse ever shows up in workspaces.created_at.
const windows = new Map<string, { start: number; count: number }>();

/** true = allowed (and counted). `limit` calls per `windowMs` for each key. */
export function take(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    return true;
  }
  if (w.count >= limit) return false;
  w.count++;
  return true;
}

export const resetRateLimits = () => windows.clear();
