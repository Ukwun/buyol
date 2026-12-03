import "server-only";

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

/** Best-effort per-instance limiter. Use an edge/shared store limiter before high-volume production traffic. */
export function assertRateLimit(key: string, limit: number, windowMs: number): void {
  const now = Date.now();
  const current = buckets.get(key);
  if (!current || current.resetAt <= now) { buckets.set(key, { count: 1, resetAt: now + windowMs }); return; }
  if (current.count >= limit) { throw new Error("Too many requests. Please try again shortly."); }
  current.count += 1;
}
