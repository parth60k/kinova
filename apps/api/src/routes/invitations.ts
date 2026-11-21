import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import { getOrCreateAppUser } from '../services/userService.js';
import {
  InviteMemberSchema,
  AcceptInvitationSchema,
} from '@kinova/shared';
import {
  createInvitation,
  getPendingInvitations,
  revokeInvitation,
  getInvitationByToken,
  acceptInvitation,
  acceptInvitationById,
  rejectInvitation,
  rejectInvitationById,
  getIncomingInvitations,
} from '../services/invitationService.js';

const router = Router();

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_HEX_REGEX = /^[0-9a-f]{64}$/i;

/**
 * POST /api/circles/:circleId/invitations
 * Creates a new circle invitation.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'invite_member' permission (OWNER only).
 * - Returns the created invitation record and the single-use plaintext token.
 */
router.post(
  '/api/circles/:circleId/invitations',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('invite_member'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = InviteMemberSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid invitation payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await createInvitation(
        circle.id,
        appUser.id,
        appUser.email,
        parseResult.data
      );

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (
        error.code === 'ALREADY_A_MEMBER' ||
        error.code === 'INVITATION_ALREADY_PENDING' ||
        error.code === 'CIRCLE_CLOSED'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation rejected' },
        });
        return;
      }

      console.error('POST /api/circles/:circleId/invitations error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to create invitation' },
      });
    }
  }
);

/**
 * GET /api/circles/:circleId/invitations
 * Lists pending invitations for a circle.
 * - Requires authentication and active circle membership.
 * - Requires 'view_member_directory_full' permission (OWNER only).
 */
router.get(
  '/api/circles/:circleId/invitations',
  requireAuth,
  requireCircleMember,
  requireCirclePermission('view_member_directory_full'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const invitations = await getPendingInvitations(circle.id);

      res.json({
        success: true,
        data: invitations,
      });
    } catch (err) {
      console.error('GET /api/circles/:circleId/invitations error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve invitations' },
      });
    }
  }
);

/**
 * DELETE /api/circles/:circleId/invitations/:invitationId
 * Revokes a pending invitation.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'invite_member' permission (OWNER only).
 */
router.delete(
  '/api/circles/:circleId/invitations/:invitationId',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('invite_member'),
  async (req: Request, res: Response): Promise<void> => {
    const rawInvitationId = req.params.invitationId;
    const invitationId = Array.isArray(rawInvitationId) ? rawInvitationId[0] : rawInvitationId;

    if (!invitationId || !UUID_REGEX.test(invitationId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid invitation ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await revokeInvitation(
        circle.id,
        invitationId,
        appUser.id,
        appUser.email
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'INVITATION_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation not found' },
        });
        return;
      }

      if (error.code === 'INVITATION_NOT_PENDING' || error.code === 'CIRCLE_CLOSED') {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Revocation rejected' },
        });
        return;
      }

      console.error('DELETE /api/circles/:circleId/invitations/:invitationId error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to revoke invitation' },
      });
    }
  }
);

/**
 * GET /api/invitations/incoming
 * Retrieves pending, unexpired invitations addressed to the authenticated user's email.
 * - Requires authentication.
 * - Uses authenticated user's email.
 * - Never exposes invitation tokens or token hashes.
 */
router.get('/api/invitations/incoming', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const authUser = req.user!;
    if (!authUser.emailConfirmedAt) {
      res.status(403).json({
        success: false,
        error: {
          code: 'FORBIDDEN',
          message: 'Email address must be verified to view incoming invitations',
        },
      });
      return;
    }

    if (!authUser.email) {
      res.json({ success: true, data: [] });
      return;
    }

    const invitations = await getIncomingInvitations(authUser.email);
    res.json({
      success: true,
      data: invitations,
    });
  } catch (err) {
    console.error('GET /api/invitations/incoming error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve incoming invitations' },
    });
  }
});

/**
 * GET /api/invitations/:token
 * Public preview of an invitation before accepting.
 * Minimized data exposure:
 * - Omits internal ID, care recipient name, and invited email.
 * - Rejects non-pending, expired, or closed circle invitations.
 */
router.get('/api/invitations/:token', async (req: Request, res: Response): Promise<void> => {
  const rawToken = req.params.token;
  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;

  if (!token || !TOKEN_HEX_REGEX.test(token)) {
    res.status(400).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid invitation token format' },
    });
    return;
  }

  try {
    const details = await getInvitationByToken(token);
    res.json({
      success: true,
      data: details,
    });
  } catch (err: unknown) {
    const error = err as { code?: string; message?: string };
    if (error.code === 'INVITATION_NOT_FOUND') {
      res.status(404).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation not found' },
      });
      return;
    }

    if (
      error.code === 'INVITATION_EXPIRED' ||
      error.code === 'INVITATION_NOT_PENDING' ||
      error.code === 'CIRCLE_CLOSED'
    ) {
      res.status(410).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation is no longer available' },
      });
      return;
    }

    console.error('GET /api/invitations/:token error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to inspect invitation' },
    });
  }
});

/**
 * POST /api/invitations/accept
 * Accepts a circle invitation.
 * - Requires authentication.
 * - Verifies verified email ownership (emailConfirmedAt, matching normalized email).
 * - Single-use token.
 */
router.post('/api/invitations/accept', requireAuth, async (req: Request, res: Response): Promise<void> => {
  const parseResult = AcceptInvitationSchema.safeParse(req.body);
  if (!parseResult.success) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid acceptance payload',
        details: parseResult.error.flatten().fieldErrors,
      },
    });
    return;
  }

  try {
    const authUser = req.user!;
    const appUser = await getOrCreateAppUser(authUser.id, authUser.email);

    const isEmailVerified = Boolean(authUser.emailConfirmedAt);

    const result = await acceptInvitation(
      parseResult.data.token,
      appUser.id,
      appUser.email,
      isEmailVerified
    );

    res.json({
      success: true,
      data: result,
    });
  } catch (err: unknown) {
    const error = err as { code?: string; message?: string };
    if (error.code === 'INVITATION_NOT_FOUND') {
      res.status(404).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation not found' },
      });
      return;
    }

    if (error.code === 'EMAIL_NOT_VERIFIED' || error.code === 'EMAIL_MISMATCH') {
      res.status(403).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation acceptance forbidden' },
      });
      return;
    }

    if (
      error.code === 'INVITATION_EXPIRED' ||
      error.code === 'INVITATION_ALREADY_USED' ||
      error.code === 'ALREADY_A_MEMBER' ||
      error.code === 'CIRCLE_CLOSED'
    ) {
      res.status(400).json({
        success: false,
        error: { code: error.code, message: error.message || 'Acceptance rejected' },
      });
      return;
    }

    console.error('POST /api/invitations/accept error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to accept invitation' },
    });
  }
});

/**
 * POST /api/invitations/reject
 * Declines a circle invitation.
 * Recipient action transitions status to 'REJECTED' (distinct from Owner 'REVOKED').
 */
router.post('/api/invitations/reject', async (req: Request, res: Response): Promise<void> => {
  const parseResult = AcceptInvitationSchema.safeParse(req.body);
  if (!parseResult.success) {
    res.status(400).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid rejection payload',
        details: parseResult.error.flatten().fieldErrors,
      },
    });
    return;
  }

  try {
    const result = await rejectInvitation(parseResult.data.token);
    res.json({
      success: true,
      data: result,
    });
  } catch (err: unknown) {
    const error = err as { code?: string; message?: string };
    if (error.code === 'INVITATION_NOT_FOUND') {
      res.status(404).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation not found' },
      });
      return;
    }

    if (
      error.code === 'INVITATION_NOT_PENDING' ||
      error.code === 'INVITATION_EXPIRED' ||
      error.code === 'CIRCLE_CLOSED'
    ) {
      res.status(400).json({
        success: false,
        error: { code: error.code, message: error.message || 'Invitation rejection rejected' },
      });
      return;
    }

    console.error('POST /api/invitations/reject error:', err);
    res.status(500).json({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Failed to decline invitation' },
    });
  }
});

/**
 * POST /api/invitations/:invitationId/accept
 * Accepts a circle invitation by invitation ID for the verified recipient.
 * - Requires authentication.
 * - Verifies verified email ownership (emailConfirmedAt, matching normalized email).
 * - Single-use transaction.
 */
router.post(
  '/api/invitations/:invitationId/accept',
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const rawInvitationId = req.params.invitationId;
    const invitationId = Array.isArray(rawInvitationId) ? rawInvitationId[0] : rawInvitationId;

    if (!invitationId || !UUID_REGEX.test(invitationId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid invitation ID format' },
      });
      return;
    }

    try {
      const authUser = req.user!;
      const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
      const isEmailVerified = Boolean(authUser.emailConfirmedAt);

      const result = await acceptInvitationById(
        invitationId,
        appUser.id,
        appUser.email,
        isEmailVerified
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'INVITATION_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation not found' },
        });
        return;
      }

      if (error.code === 'EMAIL_NOT_VERIFIED' || error.code === 'EMAIL_MISMATCH') {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: error.message || 'Invitation acceptance forbidden' },
        });
        return;
      }

      if (error.code === 'INVITATION_EXPIRED') {
        res.status(410).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation has expired' },
        });
        return;
      }

      if (error.code === 'INVITATION_ALREADY_USED') {
        res.status(409).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation has already been used' },
        });
        return;
      }

      if (error.code === 'ALREADY_A_MEMBER' || error.code === 'CIRCLE_CLOSED') {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Acceptance rejected' },
        });
        return;
      }

      console.error('POST /api/invitations/:invitationId/accept error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to accept invitation' },
      });
    }
  }
);

/**
 * POST /api/invitations/:invitationId/reject
 * Declines an invitation by invitation ID for the verified recipient.
 * - Requires authentication.
 * - Verifies verified email ownership matches invitation email.
 */
router.post(
  '/api/invitations/:invitationId/reject',
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    const rawInvitationId = req.params.invitationId;
    const invitationId = Array.isArray(rawInvitationId) ? rawInvitationId[0] : rawInvitationId;

    if (!invitationId || !UUID_REGEX.test(invitationId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid invitation ID format' },
      });
      return;
    }

    try {
      const authUser = req.user!;
      const appUser = await getOrCreateAppUser(authUser.id, authUser.email);

      const result = await rejectInvitationById(
        invitationId,
        appUser.id,
        appUser.email
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'INVITATION_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation not found' },
        });
        return;
      }

      if (error.code === 'FORBIDDEN' || error.code === 'EMAIL_MISMATCH') {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: error.message || 'Only intended recipient can decline invitation' },
        });
        return;
      }

      if (error.code === 'INVITATION_EXPIRED') {
        res.status(410).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation has expired' },
        });
        return;
      }

      if (
        error.code === 'INVITATION_NOT_PENDING' ||
        error.code === 'INVITATION_ALREADY_USED' ||
        error.code === 'CIRCLE_CLOSED'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Invitation rejection rejected' },
        });
        return;
      }

      console.error('POST /api/invitations/:invitationId/reject error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to decline invitation' },
      });
    }
  }
);

export default router;
