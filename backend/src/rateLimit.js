'use strict';

/**
 * Lightweight zero-dependency per-IP sliding-window rate limiter to protect
 * room creation, PIN checks, translation, and API endpoints from abuse.
 */
function createRateLimiter({ windowMs = 60_000, maxRequests = 120 } = {}) {
  const buckets = new Map(); // key -> { count, resetAt }

  function prune(now) {
    if (buckets.size < 2000) return;
    for (const [key, entry] of buckets.entries()) {
      if (now >= entry.resetAt) buckets.delete(key);
    }
  }

  function check(key = 'unknown', customMax = maxRequests) {
    const now = Date.now();
    prune(now);
    let entry = buckets.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, customMax - entry.count);
    return {
      allowed: entry.count <= customMax,
      remaining,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  return { check };
}

module.exports = { createRateLimiter };
