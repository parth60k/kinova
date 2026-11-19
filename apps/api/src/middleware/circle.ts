import type { Request, Response, NextFunction } from 'express';
import { pool } from '../db/client.js';
import { getOrCreateAppUser } from '../services/userService.js';
import {
  can,
  type AppUser,
  type Circle,
  type CircleMember,
  type CircleAction,
  type CircleRole,
  type MemberIdentityType,
  type CircleMemberStatus,
  type CircleStatus,
} from '@kinova/shared';

// Extend Express Request interface with circle contexts
declare global {
  namespace Express {
    interface Request {
      appUser?: AppUser;
      circle?: Circle;
      circleMember?: CircleMember;
    }
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Circle Membership Middleware.
 *
 * 1. Validates circleId parameter format.
 * 2. Resolves caller's AppUser identity from Supabase Auth.
 * 3. Resolves circle record from database (404 if not found).
 * 4. Resolves caller's ACTIVE membership from database (403 if not member -> IDOR protection).
 * 5. Attaches req.appUser, req.circle, and req.circleMember.
 */
export async function requireCircleMember(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authUser = req.user;
  if (!authUser) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
    return;
  }

  const rawCircleId = req.params.circleId;
  const circleId = Array.isArray(rawCircleId) ? rawCircleId[0] : rawCircleId;
  if (!circleId || !UUID_REGEX.test(circleId)) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_ID', message: 'Invalid circle ID format' },
    });
    return;
  }

  try {
    // 1. Resolve Kinova AppUser
    const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
    req.appUser = appUser;

    // 2. Fetch Circle from database
    const circleResult = await pool.query(
      'SELECT id, name, recipient_name, status, created_at, updated_at FROM circles WHERE id = $1',
      [circleId]
    );

    if (circleResult.rows.length === 0) {
      res.status(404).json({
        success: false,
        error: { code: 'CIRCLE_NOT_FOUND', message: 'Care circle not found' },
      });
      return;
    }

    const cRow = circleResult.rows[0];
    const circle: Circle = {
      id: cRow.id,
      name: cRow.name,
      recipientName: cRow.recipient_name,
      status: cRow.status as CircleStatus,
      createdAt: cRow.created_at.toISOString ? cRow.created_at.toISOString() : String(cRow.created_at),
      updatedAt: cRow.updated_at.toISOString ? cRow.updated_at.toISOString() : String(cRow.updated_at),
    };
    req.circle = circle;

    // 3. Resolve caller's active circle membership (IDOR protection)
    const memberResult = await pool.query(
      `SELECT id, circle_id, user_id, role, identity_type, phone_number, display_name, status, joined_at, updated_at
       FROM circle_members
       WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
      [circleId, appUser.id]
    );

    if (memberResult.rows.length === 0) {
      res.status(403).json({
        success: false,
        error: { code: 'NOT_A_CIRCLE_MEMBER', message: 'You are not an active member of this care circle' },
      });
      return;
    }

    const mRow = memberResult.rows[0];
    const circleMember: CircleMember = {
      id: mRow.id,
      circleId: mRow.circle_id,
      userId: mRow.user_id,
      role: mRow.role as CircleRole,
      identityType: mRow.identity_type as MemberIdentityType,
      displayName: mRow.display_name || appUser.displayName,
      status: mRow.status as CircleMemberStatus,
      joinedAt: mRow.joined_at.toISOString ? mRow.joined_at.toISOString() : String(mRow.joined_at),
      updatedAt: mRow.updated_at.toISOString ? mRow.updated_at.toISOString() : String(mRow.updated_at),
      user: {
        email: appUser.email,
        displayName: appUser.displayName,
      },
    };
    req.circleMember = circleMember;

    next();
  } catch (err) {
    console.error('requireCircleMember error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to verify circle membership' },
    });
  }
}

/**
 * Guard middleware that checks if the caller's role has permission for an action.
 * Leverages the shared can() permission matrix.
 */
export function requireCirclePermission(action: CircleAction) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const member = req.circleMember;
    if (!member) {
      res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Circle membership required' },
      });
      return;
    }

    if (!can(member.role, action)) {
      res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: `Your role (${member.role}) does not have permission to perform '${action}'`,
        },
      });
      return;
    }

    next();
  };
}

/**
 * Guard middleware that verifies the circle is currently ACTIVE.
 * Rejects mutating operations on CLOSED circles.
 */
export function requireActiveCircle(req: Request, res: Response, next: NextFunction): void {
  const circle = req.circle;
  if (!circle) {
    res.status(404).json({
      success: false,
      error: { code: 'CIRCLE_NOT_FOUND', message: 'Care circle not found' },
    });
    return;
  }

  if (circle.status !== 'ACTIVE') {
    res.status(400).json({
      success: false,
      error: {
        code: 'CIRCLE_CLOSED',
        message: 'This operation cannot be performed on a closed care circle',
      },
    });
    return;
  }

  next();
}
