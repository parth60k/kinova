import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import { UpdateMemberRoleSchema } from '@kinova/shared';
import { updateMemberRole, removeMember } from '../services/memberService.js';

const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/circles/:circleId/members/:memberId/role
 * Updates a circle member's role.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'change_member_role' permission (OWNER only).
 */
router.patch(
  '/api/circles/:circleId/members/:memberId/role',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('change_member_role'),
  async (req: Request, res: Response): Promise<void> => {
    const rawMemberId = req.params.memberId;
    const memberId = Array.isArray(rawMemberId) ? rawMemberId[0] : rawMemberId;

    if (!memberId || !UUID_REGEX.test(memberId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid member ID format' },
      });
      return;
    }

    const parseResult = UpdateMemberRoleSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid role update payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await updateMemberRole(
        circle.id,
        memberId,
        appUser.id,
        appUser.email,
        parseResult.data.role
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (
        error.code === 'MEMBER_NOT_FOUND' ||
        error.code === 'CIRCLE_NOT_FOUND'
      ) {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Resource not found' },
        });
        return;
      }

      if (
        error.code === 'CANNOT_CHANGE_OWNER_ROLE' ||
        error.code === 'WHATSAPP_ONLY_ROLE_IMMUTABLE' ||
        error.code === 'INVALID_ROLE' ||
        error.code === 'MEMBER_INACTIVE' ||
        error.code === 'CIRCLE_CLOSED' ||
        error.code === 'MEMBER_STATE_CONFLICT'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Role change rejected' },
        });
        return;
      }

      console.error('PATCH /api/circles/:circleId/members/:memberId/role error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to update member role' },
      });
    }
  }
);

/**
 * DELETE /api/circles/:circleId/members/:memberId
 * Removes a member from a care circle.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'remove_member' permission (OWNER only).
 */
router.delete(
  '/api/circles/:circleId/members/:memberId',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('remove_member'),
  async (req: Request, res: Response): Promise<void> => {
    const rawMemberId = req.params.memberId;
    const memberId = Array.isArray(rawMemberId) ? rawMemberId[0] : rawMemberId;

    if (!memberId || !UUID_REGEX.test(memberId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid member ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await removeMember(
        circle.id,
        memberId,
        appUser.id,
        appUser.email
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (
        error.code === 'MEMBER_NOT_FOUND' ||
        error.code === 'CIRCLE_NOT_FOUND'
      ) {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Resource not found' },
        });
        return;
      }

      if (
        error.code === 'CANNOT_REMOVE_OWNER' ||
        error.code === 'CANNOT_REMOVE_SELF' ||
        error.code === 'MEMBER_ALREADY_REMOVED' ||
        error.code === 'CIRCLE_CLOSED'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Removal rejected' },
        });
        return;
      }

      console.error('DELETE /api/circles/:circleId/members/:memberId error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to remove member' },
      });
    }
  }
);

export default router;
