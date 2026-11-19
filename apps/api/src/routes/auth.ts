import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { getOrCreateAppUser } from '../services/userService.js';
import { createReauthProof } from '../services/reauthService.js';
import { verifyUserCredentials } from '../services/authService.js';

const router = Router();

const ReauthSchema = z.object({
  password: z.string().min(1, 'Password is required for re-authentication'),
  purpose: z.string().optional().default('ownership_transfer'),
}).strict();

// Rate limiting for re-authentication: max 5 attempts per 15-minute window per user/IP
const reauthRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: 'Too many re-authentication attempts. Please try again in 15 minutes.',
});

/**
 * POST /api/auth/reauthenticate
 * Authenticates user password against Supabase Auth to produce a short-lived,
 * single-use, cryptographically signed Re-authentication Proof token.
 *
 * Security Controls:
 * - Requires existing authentication (requireAuth)
 * - Rate limited to 5 attempts per 15 minutes (HTTP 429 TOO_MANY_REQUESTS)
 * - Ephemeral client for credential verification (zero shared session mutation)
 * - Proof bound to user ID, purpose, 5-minute expiry, and single-use nonce
 * - Never logs passwords or sensitive credential parameters
 */
router.post(
  '/api/auth/reauthenticate',
  requireAuth,
  reauthRateLimiter,
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = ReauthSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid re-authentication payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    const authUser = req.user!;
    if (!authUser.email) {
      res.status(400).json({
        success: false,
        error: { code: 'NO_EMAIL', message: 'Authenticated user has no email address' },
      });
      return;
    }

    try {
      const verification = await verifyUserCredentials(authUser.email, parseResult.data.password);

      if (!verification.valid || verification.userId !== authUser.id) {
        res.status(401).json({
          success: false,
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid re-authentication credentials' },
        });
        return;
      }

      const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
      const reauthToken = createReauthProof(appUser.id, parseResult.data.purpose);

      res.json({
        success: true,
        data: {
          reauthToken,
          expiresInSeconds: 300,
        },
      });
    } catch (err) {
      console.error('POST /api/auth/reauthenticate error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to process re-authentication' },
      });
    }
  }
);

export default router;
