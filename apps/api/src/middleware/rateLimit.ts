import type { Request, Response, NextFunction } from 'express';
import { pool } from '../db/client.js';

/**
 * Creates a PostgreSQL-backed rate limiting middleware.
 * Uses an atomic UPSERT (INSERT ... ON CONFLICT (key) DO UPDATE ...) to serialize
 * concurrent requests at the row level in PostgreSQL.
 *
 * Guarantees shared rate limiting across:
 * - Multiple API instances / clustered processes
 * - Server restarts and rolling deployments
 *
 * Fails closed on database errors.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  message?: string;
  keyGenerator?: (req: Request) => string;
  prefix?: string;
}) {
  const {
    windowMs,
    maxRequests,
    message = 'Too many requests. Please try again later.',
    keyGenerator = (req: Request) => req.user?.id || req.ip || 'unknown',
    prefix = 'rl',
  } = options;

  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const rawKey = keyGenerator(req);
    const key = `${prefix}:${rawKey}`;

    try {
      const result = await pool.query(
        `INSERT INTO rate_limits (key, points, expire_at)
         VALUES ($1, 1, NOW() + ($2 || ' seconds')::INTERVAL)
         ON CONFLICT (key) DO UPDATE
         SET points = CASE
               WHEN rate_limits.expire_at < NOW() THEN 1
               ELSE rate_limits.points + 1
             END,
             expire_at = CASE
               WHEN rate_limits.expire_at < NOW() THEN NOW() + ($2 || ' seconds')::INTERVAL
               ELSE rate_limits.expire_at
             END
         RETURNING points, expire_at`,
        [key, windowSeconds]
      );

      const row = result.rows[0];
      const points = row?.points ?? 1;
      const expireAt = new Date(row?.expire_at).getTime();
      const now = Date.now();

      if (points > maxRequests) {
        const retryAfterSeconds = Math.max(1, Math.ceil((expireAt - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSeconds));
        res.status(429).json({
          success: false,
          error: {
            code: 'TOO_MANY_REQUESTS',
            message,
          },
        });
        return;
      }

      next();
    } catch (err) {
      console.error('Rate limiting database error:', err);
      // Fail closed: reject request on database error
      res.status(500).json({
        success: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Rate limiting service error',
        },
      });
    }
  };
}

/** Reset rate limit store in database (used in test teardowns) */
export async function resetRateLimits(): Promise<void> {
  try {
    await pool.query('DELETE FROM rate_limits');
  } catch (err) {
    console.error('Failed to reset rate limits:', err);
  }
}
