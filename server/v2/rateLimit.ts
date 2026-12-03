// Fixed-window in-memory rate limiter. Enough for a single instance; behind a
// load balancer, put a shared limiter (e.g. at the proxy) in front as well.
import { tooMany } from './errors';

interface Window {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Window>();

/** Throws 429 when `key` was used more than `limit` times in `windowMs`. */
export function rateLimit(key: string, limit: number, windowMs: number, message?: string): void {
  const now = Date.now();
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  entry.count++;
  if (entry.count > limit) throw tooMany(message);
}

export function clearRateLimit(key: string): void {
  buckets.delete(key);
}

// Drop expired windows now and then so the map cannot grow without bound.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key);
}, 60_000).unref();
