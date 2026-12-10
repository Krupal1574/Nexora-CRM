interface RateBucket {
  count: number;
  resetAt: number;
}

const globalForRate = globalThis as unknown as {
  crmRateBuckets?: Map<string, RateBucket>;
};

const buckets = globalForRate.crmRateBuckets ?? new Map<string, RateBucket>();
if (!globalForRate.crmRateBuckets) {
  globalForRate.crmRateBuckets = buckets;
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || now >= existing.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}
