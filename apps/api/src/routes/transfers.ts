import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import { getOrCreateAppUser } from '../services/userService.js';
import {
  InitiateOwnershipTransferSchema,
  AcceptOwnershipTransferSchema,
  RejectOwnershipTransferSchema,
  CancelOwnershipTransferSchema,
} from '@kinova/shared';
import {
  initiateOwnershipTransfer,
  acceptOwnershipTransfer,
  rejectOwnershipTransfer,
  cancelOwnershipTransfer,
  getIncomingOwnershipTransfers,
} from '../services/transferService.js';
import { verifyAndConsumeReauthProof } from '../services/reauthService.js';

const router = Router();

/**
 * GET /api/transfers/incoming (alias /api/ownership-transfers/incoming)
 * Retrieves pending incoming ownership transfer offers addressed to the authenticated user.
 * - Requires authentication.
 * - Resolves internal app user ID.
 * - Returns only pending, unexpired offers for active circles where caller is proposed owner.
 */
router.get(
  ['/api/transfers/incoming', '/api/ownership-transfers/incoming'],
  requireAuth,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const authUser = req.user!;
      const appUser = await getOrCreateAppUser(authUser.id, authUser.email);
      const transfers = await getIncomingOwnershipTransfers(appUser.id);
      res.json({
        success: true,
        data: transfers,
      });
    } catch (err) {
      console.error('GET /api/transfers/incoming error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to retrieve incoming ownership transfers' },
      });
    }
  }
);

/**
 * POST /api/circles/:circleId/ownership-transfer
 * Initiates an ownership transfer offer.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'initiate_ownership_transfer' permission (OWNER only).
 */
router.post(
  '/api/circles/:circleId/ownership-transfer',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('initiate_ownership_transfer'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = InitiateOwnershipTransferSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid transfer initiation payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await initiateOwnershipTransfer(
        circle.id,
        appUser.id,
        appUser.email,
        parseResult.data.proposedOwnerId
      );

      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (
        error.code === 'CANNOT_TRANSFER_TO_SELF' ||
        error.code === 'TRANSFER_ALREADY_PENDING' ||
        error.code === 'PROPOSED_OWNER_NOT_ACTIVE_MEMBER' ||
        error.code === 'PROPOSED_OWNER_MUST_BE_FAMILY_MEMBER' ||
        error.code === 'WHATSAPP_ONLY_CANNOT_BE_OWNER' ||
        error.code === 'CIRCLE_CLOSED'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Transfer initiation rejected' },
        });
        return;
      }

      console.error('POST /api/circles/:circleId/ownership-transfer error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to initiate ownership transfer' },
      });
    }
  }
);

/**
 * POST /api/circles/:circleId/ownership-transfer/accept
 * Accepts an ownership transfer offer.
 * - Requires authentication and active circle membership.
 * - Requires active circle status.
 * - Requires 'accept_ownership_transfer' permission (FAMILY_MEMBER only).
 * - Requires cryptographic re-authentication proof token (x-reauth-token header or reauthToken body).
 */
router.post(
  '/api/circles/:circleId/ownership-transfer/accept',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('accept_ownership_transfer'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = AcceptOwnershipTransferSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid transfer acceptance payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      // Server-verifiable re-authentication proof token verification
      // Re-authentication proof must be cryptographically signed, unexpired, bound to caller, and unconsumed.
      // Trust in client-supplied booleans (e.g. x-reauth-confirmed) is strictly removed.
      const rawProof = req.headers['x-reauth-token'] || (req.body as any)?.reauthToken;
      const proof = Array.isArray(rawProof) ? rawProof[0] : (rawProof as string | undefined);

      const reauthCheck = await verifyAndConsumeReauthProof(proof, appUser.id, 'ownership_transfer');
      if (!reauthCheck.valid) {
        const statusCode = reauthCheck.code === 'REAUTH_DATABASE_ERROR' ? 500 : 403;
        res.status(statusCode).json({
          success: false,
          error: {
            code: reauthCheck.code || 'REAUTH_REQUIRED',
            message: reauthCheck.message || 'Re-authentication required to accept ownership transfer',
          },
        });
        return;
      }

      const result = await acceptOwnershipTransfer(
        circle.id,
        parseResult.data.transferId,
        appUser.id,
        appUser.email,
        true
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (err: unknown) {
      const error = err as { code?: string; message?: string };
      if (error.code === 'REAUTH_REQUIRED') {
        res.status(403).json({
          success: false,
          error: { code: 'REAUTH_REQUIRED', message: error.message || 'Re-authentication required' },
        });
        return;
      }

      if (error.code === 'FORBIDDEN') {
        res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: error.message || 'Access denied' },
        });
        return;
      }

      if (error.code === 'TRANSFER_OFFER_NOT_FOUND' || error.code === 'CIRCLE_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Offer not found' },
        });
        return;
      }

      if (
        error.code === 'TRANSFER_OFFER_EXPIRED' ||
        error.code === 'TRANSFER_OFFER_NOT_PENDING' ||
        error.code === 'INVALID_CURRENT_OWNER_STATE' ||
        error.code === 'INVALID_PROPOSED_OWNER_STATE' ||
        error.code === 'CIRCLE_CLOSED'
      ) {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Transfer acceptance rejected' },
        });
        return;
      }

      console.error('POST /api/circles/:circleId/ownership-transfer/accept error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to accept ownership transfer' },
      });
    }
  }
);

/**
 * POST /api/circles/:circleId/ownership-transfer/reject
 * Declines an ownership transfer offer.
 * - Requires authentication and active circle membership.
 * - Requires 'reject_ownership_transfer' permission (FAMILY_MEMBER only).
 */
router.post(
  '/api/circles/:circleId/ownership-transfer/reject',
  requireAuth,
  requireCircleMember,
  requireCirclePermission('reject_ownership_transfer'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = RejectOwnershipTransferSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid transfer rejection payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await rejectOwnershipTransfer(
        circle.id,
        parseResult.data.transferId,
        appUser.id,
        appUser.email
      );

      res.json({
        success: true,
        data: result,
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

      if (error.code === 'TRANSFER_OFFER_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Offer not found' },
        });
        return;
      }

      if (error.code === 'TRANSFER_OFFER_EXPIRED' || error.code === 'TRANSFER_OFFER_NOT_PENDING') {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Transfer rejection rejected' },
        });
        return;
      }

      console.error('POST /api/circles/:circleId/ownership-transfer/reject error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to decline ownership transfer' },
      });
    }
  }
);

/**
 * POST /api/circles/:circleId/ownership-transfer/cancel
 * Cancels a pending ownership transfer offer.
 * - Requires authentication and active circle membership.
 * - Requires 'cancel_ownership_transfer' permission (OWNER only).
 */
router.post(
  '/api/circles/:circleId/ownership-transfer/cancel',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('cancel_ownership_transfer'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = CancelOwnershipTransferSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid transfer cancellation payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const result = await cancelOwnershipTransfer(
        circle.id,
        parseResult.data.transferId,
        appUser.id,
        appUser.email
      );

      res.json({
        success: true,
        data: result,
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

      if (error.code === 'TRANSFER_OFFER_NOT_FOUND') {
        res.status(404).json({
          success: false,
          error: { code: error.code, message: error.message || 'Offer not found' },
        });
        return;
      }

      if (error.code === 'TRANSFER_OFFER_NOT_PENDING') {
        res.status(400).json({
          success: false,
          error: { code: error.code, message: error.message || 'Transfer cancellation rejected' },
        });
        return;
      }

      console.error('POST /api/circles/:circleId/ownership-transfer/cancel error:', err);
      res.status(500).json({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'Failed to cancel ownership transfer' },
      });
    }
  }
);

export default router;
