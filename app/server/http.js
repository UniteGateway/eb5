/** Small HTTP helpers: rate limiting (stored in Postgres, so it holds across serverless instances), validation, errors. */
export class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

/** Fixed-window rate limit per client IP and key. */
export function rateLimit(db, { key, limit, windowMs }) {
  return async (req, res, next) => {
    try {
      const k = `${key}:${req.ip}`;
      const r = await db.one(`insert into rate_hits (key, n, reset_at) values (?, 1, now() + ?::int * interval '1 millisecond')
        on conflict (key) do update set n = case when rate_hits.reset_at < now() then 1 else rate_hits.n + 1 end,
          reset_at = case when rate_hits.reset_at < now() then excluded.reset_at else rate_hits.reset_at end
        returning n, reset_at`, k, windowMs);
      if (Math.random() < 0.02) db.run("delete from rate_hits where reset_at < now() - interval '1 hour'").catch(() => {});
      if (r.n > (typeof limit === 'function' ? limit() : limit)) {
        res.set('Retry-After', String(Math.max(1, Math.ceil((new Date(r.reset_at) - Date.now()) / 1000))));
        return res.status(429).json({ statusCode: 429, message: 'Too many requests. Please wait a minute and try again.' });
      }
      next();
    } catch (e) { next(e); }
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
