// ============================================================================
// Kinova Shared Zod Validation Schemas
// Reusable validation for API endpoints and frontend forms.
// Schemas use strict() to reject unrecognized and unexpected fields.
// ============================================================================

import { z } from 'zod';
import {
  INVITABLE_ROLES,
  CONFIRMABLE_DOSE_STATES,
  TASK_PRIORITIES,
} from './types.js';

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

// ============================================================================
// Phase 3: Medication Schedules & Dose Tracking Schemas (PRD §7.3, §8)
// ============================================================================

const TIME_OF_DAY_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validation for creating a medication schedule (PRD §7.3, §8).
 * Only Circle Owner has permission to create medication schedules.
 */
export const CreateMedicationScheduleSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Medication name is required')
      .max(100, 'Medication name cannot exceed 100 characters'),
    dosage: z
      .string()
      .trim()
      .min(1, 'Dosage is required (e.g., 50mg, 1 tablet)')
      .max(100, 'Dosage cannot exceed 100 characters'),
    frequency: z
      .string()
      .trim()
      .min(1, 'Frequency is required')
      .max(50, 'Frequency cannot exceed 50 characters'),
    timesOfDay: z
      .array(
        z
          .string()
          .trim()
          .regex(TIME_OF_DAY_REGEX, 'Each time must be in 24-hour HH:MM format')
      )
      .min(1, 'At least one scheduled time of day is required')
      .max(24, 'Cannot schedule more than 24 doses per day')
      .refine(
        (times) => new Set(times).size === times.length,
        'Duplicate dose times are not permitted'
      ),
    instructions: z
      .string()
      .trim()
      .max(500, 'Instructions cannot exceed 500 characters')
      .optional()
      .nullable(),
    assignedMemberId: z
      .string()
      .uuid('Assigned member must be a valid user UUID')
      .optional()
      .nullable(),
    recipientUserId: z
      .string()
      .uuid('Recipient must be a valid user UUID')
      .optional()
      .nullable(),
    startDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'Start date must be in YYYY-MM-DD format'),
    endDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'End date must be in YYYY-MM-DD format')
      .optional()
      .nullable(),
  })
  .strict()
  .refine(
    (data) => {
      if (data.endDate && data.startDate) {
        return data.endDate >= data.startDate;
      }
      return true;
    },
    {
      message: 'End date cannot be earlier than start date',
      path: ['endDate'],
    }
  );
export type CreateMedicationScheduleInput = z.infer<typeof CreateMedicationScheduleSchema>;

/**
 * Validation for updating an existing medication schedule (PRD §7.3, §8).
 * Only Circle Owner has permission to update schedules.
 */
export const UpdateMedicationScheduleSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Medication name is required')
      .max(100, 'Medication name cannot exceed 100 characters')
      .optional(),
    dosage: z
      .string()
      .trim()
      .min(1, 'Dosage is required')
      .max(100, 'Dosage cannot exceed 100 characters')
      .optional(),
    frequency: z
      .string()
      .trim()
      .min(1, 'Frequency is required')
      .max(50, 'Frequency cannot exceed 50 characters')
      .optional(),
    timesOfDay: z
      .array(
        z
          .string()
          .trim()
          .regex(TIME_OF_DAY_REGEX, 'Each time must be in 24-hour HH:MM format')
      )
      .min(1, 'At least one scheduled time of day is required')
      .max(24, 'Cannot schedule more than 24 doses per day')
      .refine(
        (times) => new Set(times).size === times.length,
        'Duplicate dose times are not permitted'
      )
      .optional(),
    instructions: z
      .string()
      .trim()
      .max(500, 'Instructions cannot exceed 500 characters')
      .optional()
      .nullable(),
    assignedMemberId: z
      .string()
      .uuid('Assigned member must be a valid user UUID')
      .optional()
      .nullable(),
    recipientUserId: z
      .string()
      .uuid('Recipient must be a valid user UUID')
      .optional()
      .nullable(),
    startDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'Start date must be in YYYY-MM-DD format')
      .optional(),
    endDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'End date must be in YYYY-MM-DD format')
      .optional()
      .nullable(),
    status: z.enum(['ACTIVE', 'ARCHIVED']).optional(),
  })
  .strict()
  .refine(
    (data) => {
      if (data.endDate && data.startDate) {
        return data.endDate >= data.startDate;
      }
      return true;
    },
    {
      message: 'End date cannot be earlier than start date',
      path: ['endDate'],
    }
  );
export type UpdateMedicationScheduleInput = z.infer<typeof UpdateMedicationScheduleSchema>;

/**
 * Validation for confirming a dose instance (PRD §7.3, §8).
 * Confirmation is accepted from assignee, active escalation target, or Owner.
 * Cannot confirm as SCHEDULED, REMINDED, or UNCONFIRMED (system states).
 */
export const ConfirmDoseSchema = z
  .object({
    status: z.enum(CONFIRMABLE_DOSE_STATES, {
      errorMap: () => ({
        message: 'Status must be TAKEN, SKIPPED, or NEEDS_ASSISTANCE',
      }),
    }),
    notes: z
      .string()
      .trim()
      .max(500, 'Confirmation notes cannot exceed 500 characters')
      .optional()
      .nullable(),
    isOnBehalf: z.boolean().optional(),
  })
  .strict();
export type ConfirmDoseInput = z.infer<typeof ConfirmDoseSchema>;

// ============================================================================
// Phase 3: Care Tasks Schemas (PRD §7.4, §8)
// ============================================================================

/**
 * Validation for creating a care task (PRD §7.4, §8).
 * Only Circle Owner can create and assign care tasks.
 */
export const CreateCareTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Task title is required')
      .max(200, 'Task title cannot exceed 200 characters'),
    description: z
      .string()
      .trim()
      .max(2000, 'Description cannot exceed 2000 characters')
      .optional()
      .nullable(),
    dueDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'Due date must be in YYYY-MM-DD format'),
    dueTime: z
      .string()
      .trim()
      .regex(TIME_OF_DAY_REGEX, 'Due time must be in 24-hour HH:MM format')
      .optional()
      .nullable(),
    priority: z
      .enum(TASK_PRIORITIES, {
        errorMap: () => ({
          message: 'Priority must be LOW, MEDIUM, HIGH, or URGENT',
        }),
      })
      .default('MEDIUM'),
    assignedMemberId: z
      .string()
      .uuid('Assigned member must be a valid user UUID')
      .optional()
      .nullable(),
  })
  .strict();
export type CreateCareTaskInput = z.infer<typeof CreateCareTaskSchema>;

/**
 * Validation for updating a care task (PRD §7.4, §8).
 * Only Circle Owner can edit task parameters or cancel/archive.
 */
export const UpdateCareTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Task title is required')
      .max(200, 'Task title cannot exceed 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(2000, 'Description cannot exceed 2000 characters')
      .optional()
      .nullable(),
    dueDate: z
      .string()
      .trim()
      .regex(DATE_REGEX, 'Due date must be in YYYY-MM-DD format')
      .optional(),
    dueTime: z
      .string()
      .trim()
      .regex(TIME_OF_DAY_REGEX, 'Due time must be in 24-hour HH:MM format')
      .optional()
      .nullable(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    assignedMemberId: z
      .string()
      .uuid('Assigned member must be a valid user UUID')
      .optional()
      .nullable(),
    status: z.enum(['PENDING', 'CANCELLED', 'ARCHIVED']).optional(),
  })
  .strict();
export type UpdateCareTaskInput = z.infer<typeof UpdateCareTaskSchema>;

/**
 * Validation for completing a care task (PRD §7.4, §8).
 * Assignee, family members, or owner can mark a task complete.
 */
export const CompleteCareTaskSchema = z
  .object({
    notes: z
      .string()
      .trim()
      .max(500, 'Completion notes cannot exceed 500 characters')
      .optional()
      .nullable(),
  })
  .strict();
export type CompleteCareTaskInput = z.infer<typeof CompleteCareTaskSchema>;

// ----------------------------------------------------------------------------
// Phase 3 / Migration 005: Privacy & Grant Schemas
// ----------------------------------------------------------------------------

export const CreateMedicationGrantSchema = z
  .object({
    userId: z.string().uuid('Grantee must be a valid user UUID'),
    grantLevel: z.enum(['VIEW', 'ADMINISTER', 'MANAGE']),
    expiresAt: z.string().datetime().optional().nullable(),
  })
  .strict();
export type CreateMedicationGrantInput = z.infer<typeof CreateMedicationGrantSchema>;

export const CreateConsentRequestSchema = z
  .object({
    requestedGrantLevel: z.enum(['VIEW', 'ADMINISTER', 'MANAGE']).default('ADMINISTER'),
    notes: z.string().trim().max(500, 'Request notes cannot exceed 500 characters').optional().nullable(),
  })
  .strict();
export type CreateConsentRequestInput = z.infer<typeof CreateConsentRequestSchema>;

export const RespondConsentRequestSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']),
    responseNotes: z.string().trim().max(500, 'Response notes cannot exceed 500 characters').optional().nullable(),
  })
  .strict();
export type RespondConsentRequestInput = z.infer<typeof RespondConsentRequestSchema>;
