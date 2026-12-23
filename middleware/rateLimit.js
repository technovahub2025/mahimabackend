const createRateLimiter = ({ windowMs, max, message = "Too many requests" }) => {
  const buckets = new Map();

  return (req, res, next) => {
    const key = `${req.ip || req.socket?.remoteAddress || "unknown"}:${req.path}`;
    const now = Date.now();
    const current = buckets.get(key);
    const bucket = !current || current.expiresAt <= now
      ? { count: 0, expiresAt: now + windowMs }
      : current;

    bucket.count += 1;
    buckets.set(key, bucket);

    if (bucket.count > max) {
      res.set("Retry-After", String(Math.ceil((bucket.expiresAt - now) / 1000)));
      return res.status(429).json({ message });
    }

    return next();
  };
};

module.exports = { createRateLimiter };
