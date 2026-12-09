// Pure module (no server-only). Best-effort, per serverless instance.
import { RATE_LIMIT_PER_DAY, RATE_LIMIT_PER_MINUTE } from "./limits";

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number; scope: "minute" | "day" };

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function createRateLimiter(opts: {
  perMinute: number;
  perDay: number;
  now?: () => number;
  maxKeys?: number;
}) {
  const now = opts.now ?? Date.now;
  const maxKeys = opts.maxKeys ?? 10_000;
  // Map preserves insertion order -> oldest-inserted first for eviction.
  const hits = new Map<string, number[]>();

  function prune(t: number) {
    for (const [k, ts] of hits) {
      if (ts.length === 0 || t - ts[ts.length - 1] >= DAY_MS) hits.delete(k);
    }
  }

  function retryAfter(oldest: number, windowMs: number, t: number) {
    return Math.max(1, Math.ceil((oldest + windowMs - t) / 1000));
  }

  return {
    check(key: string): RateLimitResult {
      const t = now();
      const existing = hits.get(key);
      const ts = (existing ?? []).filter((x) => t - x < DAY_MS);

      if (ts.length >= opts.perDay) {
        if (existing) hits.set(key, ts);
        return { allowed: false, retryAfterSeconds: retryAfter(ts[0], DAY_MS, t), scope: "day" };
      }
      const inMinute = ts.filter((x) => t - x < MINUTE_MS);
      if (inMinute.length >= opts.perMinute) {
        if (existing) hits.set(key, ts);
        return {
          allowed: false,
          retryAfterSeconds: retryAfter(inMinute[0], MINUTE_MS, t),
          scope: "minute",
        };
      }

      ts.push(t);
      if (existing) {
        hits.set(key, ts);
      } else {
        if (hits.size >= maxKeys) {
          prune(t);
          while (hits.size >= maxKeys) {
            const oldest = hits.keys().next().value;
            if (oldest === undefined) break;
            hits.delete(oldest);
          }
        }
        hits.set(key, ts);
      }
      return { allowed: true };
    },
  };
}

export const rateLimiter = createRateLimiter({
  perMinute: RATE_LIMIT_PER_MINUTE,
  perDay: RATE_LIMIT_PER_DAY,
});

/** Separate, roomier bucket for slot lookups so browsing dates never eats the chat budget. */
export const availabilityRateLimiter = createRateLimiter({ perMinute: 30, perDay: 300 });
