import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { pool } from '../db/client.js';
import type { MeResponse } from '@kinova/shared';

const router = Router();

/**
 * GET /api/me
 * Protected endpoint — requires valid Supabase access token.
 * Returns the authenticated user's info and app user record if it exists.
 * Creates an app user record on first authenticated request (auto-provision).
 */
router.get('/api/me', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const user = req.user;

  if (!user) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
    return;
  }

  try {
    // Try to find existing app user
    let result = await pool.query(
      'SELECT id, auth_id, email, display_name, created_at, updated_at FROM users WHERE auth_id = $1',
      [user.id]
    );

    // Auto-provision app user on first login
    if (result.rows.length === 0) {
      result = await pool.query(
        `INSERT INTO users (auth_id, email, display_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (auth_id) DO UPDATE SET email = EXCLUDED.email, updated_at = NOW()
         RETURNING id, auth_id, email, display_name, created_at, updated_at`,
        [user.id, user.email || null, user.email?.split('@')[0] || null]
      );
    }

    const appUser = result.rows[0]
      ? {
          id: result.rows[0].id,
          authId: result.rows[0].auth_id,
          email: result.rows[0].email,
          displayName: result.rows[0].display_name,
          createdAt: result.rows[0].created_at,
          updatedAt: result.rows[0].updated_at,
        }
      : null;

    const response: MeResponse = {
      id: user.id,
      email: user.email || null,
      createdAt: appUser?.createdAt || new Date().toISOString(),
      appUser,
    };

    res.json({ success: true, data: response });
  } catch (err) {
    console.error('GET /api/me error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve user profile' },
    });
  }
});

export default router;
