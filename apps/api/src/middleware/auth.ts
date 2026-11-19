import { createClient } from '@supabase/supabase-js';
import { config } from '../config.js';
import type { Request, Response, NextFunction } from 'express';

// Extend Express Request interface to include authenticated user
declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email?: string;
        emailConfirmedAt?: string | null;
        lastSignInAt?: string;
      };
    }
  }
}

// Admin client for server-side token verification
export const supabaseAdmin = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

export interface AuthenticatedUser {
  id: string;
  email?: string;
  emailConfirmedAt?: string | null;
  lastSignInAt?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

/**
 * Express middleware: verifies Supabase JWT access token.
 *
 * Extracts the Bearer token from the Authorization header,
 * verifies it with Supabase Auth (server-side), and attaches
 * the verified user to req.user.
 *
 * Returns 401 if token is missing, invalid, or expired.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Missing or invalid authorization header' },
    });
    return;
  }

  const token = authHeader.slice(7); // Remove 'Bearer '

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !data.user) {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' },
      });
      return;
    }

    req.user = {
      id: data.user.id,
      email: data.user.email,
      emailConfirmedAt: data.user.email_confirmed_at || (data.user as any).confirmed_at || null,
      lastSignInAt: data.user.last_sign_in_at,
    };

    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Authentication service error' },
    });
  }
}

/** Check if Supabase Auth is configured and responsive */
export async function checkAuth(): Promise<boolean> {
  try {
    // A lightweight check — the admin client settings endpoint
    const { error } = await supabaseAdmin.auth.getSession();
    // getSession on admin client won't have a session, but shouldn't throw
    return !error;
  } catch {
    return false;
  }
}
