import { performance } from 'node:perf_hooks';

export function createIpRateLimiter({
  limit, message, windowMs = 60_000, maxClients = 4096, now = () => performance.now()
}) {
  const windows = new Map();

  return (req, res, next) => {
    const time = now();
    // Expiration follows insertion order. Keep active budgets even at capacity.
    for (const [key, window] of windows) {
      if (window.expiresAt > time) break;
      windows.delete(key);
    }

    const ip = req.ip || req.socket?.remoteAddress || 'unknown-ip';
    let window = windows.get(ip);
    if (!window && windows.size < maxClients) {
      window = { count: 0, expiresAt: time + windowMs };
      windows.set(ip, window);
    }

    if (!window || window.count >= limit) {
      return res.status(429).json({ error: message });
    }
    window.count++;
    return next();
  };
}
