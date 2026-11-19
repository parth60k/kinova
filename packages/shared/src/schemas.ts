// ============================================================================
// Kinova Shared Zod Validation Schemas
// Reusable validation for API endpoints and frontend forms.
// Schemas use strict() to reject unrecognized and unexpected fields.
// ============================================================================

import { z } from 'zod';
import { INVITABLE_ROLES } from './types.js';

/**
 * Validation for creating a new care circle.
 * Rejects unexpected properties.
 */
export const CreateCircleSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Circle name must be at least 2 characters')
      .max(100, 'Circle name cannot exceed 100 characters'),
    recipientName: z
      .string()
      .trim()
      .min(1, 'Recipient name is required')
      .max(100, 'Recipient name cannot exceed 100 characters'),
  })
  .strict();
export type CreateCircleInput = z.infer<typeof CreateCircleSchema>;

/**
 * Validation for inviting a new member (PRD §5.1, §7.2).
 * Only non-Owner roles can be invited. Attempting to invite an OWNER is strictly rejected.
 */
export const InviteMemberSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Valid email address is required'),
    role: z.enum(INVITABLE_ROLES, {
      errorMap: () => ({
        message: 'Invited role must be FAMILY_MEMBER, HELPER, or RECIPIENT. OWNER cannot be invited.',
      }),
    }),
  })
  .strict();
export type InviteMemberInput = z.infer<typeof InviteMemberSchema>;

/**
 * Validation for updating an existing member's role (PRD §5.1).
 * Roles can only be adjusted between non-Owner roles.
 * Direct promotion to OWNER is blocked (must use ownership transfer).
 */
export const UpdateMemberRoleSchema = z
  .object({
    role: z.enum(INVITABLE_ROLES, {
      errorMap: () => ({
        message: 'Role must be FAMILY_MEMBER, HELPER, or RECIPIENT. Ownership requires explicit transfer.',
      }),
    }),
  })
  .strict();
export type UpdateMemberRoleInput = z.infer<typeof UpdateMemberRoleSchema>;

/**
 * Validation for accepting a circle invitation.
 *
 * Token Format Specification:
 * - 32 cryptographically secure random bytes generated via crypto.randomBytes(32).
 * - Encoded as a 64-character lowercase hexadecimal string (256 bits of entropy).
 * - In the database, the token is stored hashed (SHA-256) to prevent token leakage.
 * - Single-use; expires after 7 days from creation.
 */
export const AcceptInvitationSchema = z
  .object({
    token: z
      .string()
      .trim()
      .toLowerCase()
      .regex(
        /^[0-9a-f]{64}$/,
        'Invitation token must be a valid 64-character hexadecimal string'
      ),
  })
  .strict();
export type AcceptInvitationInput = z.infer<typeof AcceptInvitationSchema>;

/**
 * Validation for initiating an ownership transfer (PRD §5.1).
 * Only the current active Owner can initiate.
 * Target must be an existing, active FAMILY_MEMBER in the circle.
 */
export const InitiateOwnershipTransferSchema = z
  .object({
    proposedOwnerId: z.string().uuid('Proposed owner must be a valid user UUID'),
  })
  .strict();
export type InitiateOwnershipTransferInput = z.infer<typeof InitiateOwnershipTransferSchema>;

/**
 * Validation for accepting an ownership transfer offer (PRD §5.1).
 * Only the designated target FAMILY_MEMBER can accept.
 */
export const AcceptOwnershipTransferSchema = z
  .object({
    transferId: z.string().uuid('Transfer ID must be a valid UUID'),
  })
  .strict();
export type AcceptOwnershipTransferInput = z.infer<typeof AcceptOwnershipTransferSchema>;

/**
 * Validation for explicitly rejecting an ownership transfer offer.
 * Only the designated target FAMILY_MEMBER can decline.
 */
export const RejectOwnershipTransferSchema = z
  .object({
    transferId: z.string().uuid('Transfer ID must be a valid UUID'),
  })
  .strict();
export type RejectOwnershipTransferInput = z.infer<typeof RejectOwnershipTransferSchema>;

/**
 * Validation for cancelling a pending ownership transfer offer.
 * Only the current active Owner can cancel their pending offer.
 */
export const CancelOwnershipTransferSchema = z
  .object({
    transferId: z.string().uuid('Transfer ID must be a valid UUID'),
  })
  .strict();
export type CancelOwnershipTransferInput = z.infer<typeof CancelOwnershipTransferSchema>;
