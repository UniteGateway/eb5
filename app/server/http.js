/** Small HTTP helpers: rate limiting, validation, errors. */
export class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

/** In-memory fixed-window rate limit per IP and key. Enough for one server; use a shared store if you run several. */
export function rateLimit({ key, limit, windowMs }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const k = `${key}:${req.ip}`; const now = Date.now();
    let h = hits.get(k); if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(k, h); }
    if (++h.n > limit) { res.set('Retry-After', String(Math.ceil((h.reset - now) / 1000))); return res.status(429).json({ statusCode: 429, message: 'Too many requests. Please wait a minute and try again.' }); }
    next();
  };
}

/** Parse with a zod schema or throw 400 { issues }. */
export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) throw new HttpError(400, 'Invalid input', { error: 'ValidationError', issues: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
  return r.data;
}

export const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export function errorHandler(err, req, res, _next) { // eslint-disable-line no-unused-vars
  if (err instanceof HttpError) return res.status(err.status).json({ statusCode: err.status, message: err.message, ...(err.extra || {}) });
  if (err?.type === 'entity.too.large') return res.status(413).json({ statusCode: 413, message: 'Request too large' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ statusCode: 400, message: 'Invalid JSON' });
  console.error('[goeb5] error', req.method, req.path, err?.message); // never log bodies: they can hold personal data
  res.status(500).json({ statusCode: 500, message: 'Something went wrong' });
}
