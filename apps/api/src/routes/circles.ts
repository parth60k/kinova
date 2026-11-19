import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import { getOrCreateAppUser } from '../services/userService.js';
import {
  createCircle,
  getUserCircles,
  getCircleDetails,
  getCircleMembers,
  updateCircle,
} from '../services/circleService.js';
import { CreateCircleSchema } from '@kinova/shared';

const router = Router();

const UpdateCircleSchema = z.object({
  name: z.string().min(2, 'Circle name must be at least 2 characters').max(100).optional(),
  recipientName: z.string().min(1, 'Recipient name is required').max(100).optional(),
}).strict().refine(data => data.name !== undefined || data.recipientName !== undefined, {
  message: 'At least one field (name or recipientName) must be provided for update',
});

/**
 * POST /api/circles
 * Creates a new care circle. The authenticated user becomes the initial OWNER.
 * Atomic transaction (circle + owner + audit).
 */
router.post('/api/circles', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const authUser = req.user!;

  const parseResult = CreateCircleSchema.safeParse(req.body);
  if (!parseResult.success) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid circle creation parameters',
        details: parseResult.error.flatten().fieldErrors,
      },
    });
    return;
  }

  try {
    const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
    const result = await createCircle(appUser.id, appUser.email, parseResult.data);

    res.status(201).json({
      success: true,
      data: result,
    });
  } catch (err) {
    console.error('POST /api/circles error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to create care circle' },
    });
  }
});

/**
 * GET /api/circles
 * Lists all care circles where the authenticated user is an active member.
 */
router.get('/api/circles', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const authUser = req.user!;

  try {
    const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
    const circles = await getUserCircles(appUser.id);

    res.json({
      success: true,
      data: circles,
    });
  } catch (err) {
    console.error('GET /api/circles error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve care circles' },
    });
  }
});

/**
 * GET /api/circles/:circleId
 * Retrieves circle details with role-filtered member directory and display capabilities.
 * Enforces IDOR protection via requireCircleMember.
 */
router.get(
  '/api/circles/:circleId',
  requireAuth,
  requireCircleMember,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const member = req.circleMember!;
      const appUser = req.appUser!;

      const details = await getCircleDetails(circle, member.role, appUser.id);

      res.json({
        success: true,
        data: details,
      });
    } catch (err) {
      console.error('GET /api/circles/:circleId error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve circle details' },
      });
    }
  }
);

/**
 * GET /api/circles/:circleId/members
 * Retrieves members of a care circle.
 * - OWNER: Full directory including emails.
 * - FAMILY_MEMBER / RECIPIENT: Redacted summaries (no emails).
 * - HELPER: 403 Forbidden (no directory access).
 */
router.get(
  '/api/circles/:circleId/members',
  requireAuth,
  requireCircleMember,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const member = req.circleMember!;

      const members = await getCircleMembers(circle.id, member.role);

      res.json({
        success: true,
        data: members,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: error.message || 'Access denied' },
        });
        return;
      }

      console.error('GET /api/circles/:circleId/members error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve circle members' },
      });
    }
  }
);

/**
 * PATCH /api/circles/:circleId
 * Updates circle name and/or recipient name.
 * Requires ACTIVE circle status and 'edit_circle' permission (OWNER only).
 */
router.patch(
  '/api/circles/:circleId',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('edit_circle'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = UpdateCircleSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid update parameters',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;
      const updated = await updateCircle(circle.id, appUser.id, appUser.email, parseResult.data);

      res.json({
        success: true,
        data: updated,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'CIRCLE_CLOSED') {
        res.status(400).json({
          success: false,
          error: {
            code: 'CIRCLE_CLOSED',
            message: 'This operation cannot be performed on a closed care circle',
          },
        });
        return;
      }
      if (error.code === 'CIRCLE_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: 'CIRCLE_NOT_FOUND', message: 'Care circle not found' },
        });
        return;
      }

      console.error('PATCH /api/circles/:circleId error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to update circle details' },
      });
    }
  }
);

export default router;
