/**
 * Small in-memory rate limiter for invitation endpoints.
 * It is intentionally simple and needs no extra dependency.
 */
export function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 30,
  keyGenerator,
  message = 'Too many requests. Please wait a moment and try again.',
} = {}) {
  const hits = new Map();

  return function rateLimiter(req, res, next) {
    const key = keyGenerator
      ? keyGenerator(req)
      : req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();

    // Remove a few old entries so the map does not grow without limit.
    if (hits.size > 5000) {
      for (const [entryKey, entry] of hits) {
        if (entry.resetAt <= now) hits.delete(entryKey);
      }
    }

    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({ error: message });
    }

    return next();
  };
}

export default { createRateLimiter };
