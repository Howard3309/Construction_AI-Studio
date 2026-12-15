export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

interface BucketEntry {
  count: number;
  resetAtMs: number;
}

/**
 * Bounded in-memory fixed-window rate limiter with automatic stale-entry eviction.
 * Designed to protect authentication endpoints and paid third-party GST/HSN APIs
 * without introducing unbounded memory growth.
 */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(options: { maxRequests: number; windowMs: number; maxKeys?: number }) {
    if (!Number.isInteger(options.maxRequests) || options.maxRequests <= 0) {
      throw new Error('maxRequests must be a positive integer.');
    }
    if (!Number.isInteger(options.windowMs) || options.windowMs <= 0) {
      throw new Error('windowMs must be a positive integer.');
    }
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? 10_000;
  }

  public consume(key: string, nowMs: number = Date.now()): RateLimitResult {
    this.prune(nowMs);

    const existing = this.buckets.get(key);
    if (!existing || existing.resetAtMs <= nowMs) {
      this.buckets.set(key, {
        count: 1,
        resetAtMs: nowMs + this.windowMs,
      });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds: 0,
    };
  }

  private prune(nowMs: number): void {
    for (const [k, entry] of this.buckets.entries()) {
      if (entry.resetAtMs <= nowMs) {
        this.buckets.delete(k);
      }
    }
    if (this.buckets.size >= this.maxKeys) {
      const overflow = this.buckets.size - this.maxKeys + 1;
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed++;
        if (removed >= overflow) break;
      }
    }
  }
}
