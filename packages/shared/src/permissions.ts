// ============================================================================
// Kinova Permission Matrix & Capability Resolver
// Enforces PRD Section 5, Section 7.2, Section 7.7, and Section 8.
// Stored as shared data for API authorization guards, UI capabilities, and tests.
// ============================================================================

import type { CircleRole, CircleCapabilities } from './types.js';

export type CircleAction =
  | 'manage_members'
  | 'invite_member'
  | 'remove_member'
  | 'change_member_role'
  | 'initiate_ownership_transfer'
  | 'cancel_ownership_transfer'
  | 'accept_ownership_transfer'
  | 'reject_ownership_transfer'
  | 'view_circle_overview'
  | 'view_circle_settings'
  | 'view_member_directory_full'
  | 'view_member_roster_basic'
  | 'view_circle_audit'
  | 'view_own_audit'
  | 'view_recipient_access_audit'
  | 'edit_circle'
  | 'manage_medications'
  | 'view_medications'
  | 'confirm_dose'
  | 'manage_tasks'
  | 'complete_task';

/**
 * Strict role-to-action permission matrix based on PRD §5 & §8.
 *
 * Scoping rules:
 * - OWNER: Full administrative control of circle, members, settings, medication schedules, care tasks, and full audit logs.
 * - FAMILY_MEMBER: Read-only access to general circle info, caregiver roster, and assigned care/confirmation duties.
 * - HELPER: Sees only assigned doses/tasks and minimum medication information. Does not browse member directories or audit logs.
 * - RECIPIENT: Own care information. Sees care circle roster. Controls private records and views own private-record access audit.
 */
export const CIRCLE_PERMISSIONS: Record<CircleRole, Record<CircleAction, boolean>> = {
  OWNER: {
    manage_members: true,
    invite_member: true,
    remove_member: true,
    change_member_role: true,
    initiate_ownership_transfer: true,
    cancel_ownership_transfer: true,
    accept_ownership_transfer: false, // Already owner
    reject_ownership_transfer: false,
    view_circle_overview: true,
    view_circle_settings: true,
    view_member_directory_full: true,
    view_member_roster_basic: true,
    view_circle_audit: true,
    view_own_audit: true,
    view_recipient_access_audit: false, // Recipient-private access is controlled strictly by RECIPIENT (PRD §7.7)
    edit_circle: true,
    manage_medications: true,
    view_medications: true,
    confirm_dose: true,
    manage_tasks: true,
    complete_task: true,
  },
  FAMILY_MEMBER: {
    manage_members: false,
    invite_member: false,
    remove_member: false,
    change_member_role: false,
    initiate_ownership_transfer: false,
    cancel_ownership_transfer: false,
    accept_ownership_transfer: true, // Only an active Family Member can accept an ownership transfer offer (PRD §5.1)
    reject_ownership_transfer: true, // Designated Family Member can decline the offer
    view_circle_overview: true,
    view_circle_settings: false,
    view_member_directory_full: false, // Full details (emails) are redacted for non-owners
    view_member_roster_basic: true, // Can see names and roles of caregivers in the circle
    view_circle_audit: false,
    view_own_audit: true, // PRD §8: "Own actions"
    view_recipient_access_audit: false,
    edit_circle: false,
    manage_medications: false,
    view_medications: true,
    confirm_dose: true,
    manage_tasks: false,
    complete_task: true,
  },
  HELPER: {
    manage_members: false,
    invite_member: false,
    remove_member: false,
    change_member_role: false,
    initiate_ownership_transfer: false,
    cancel_ownership_transfer: false,
    accept_ownership_transfer: false,
    reject_ownership_transfer: false,
    view_circle_overview: true, // Can see circle name/recipient name for context
    view_circle_settings: false,
    view_member_directory_full: false,
    view_member_roster_basic: false, // PRD §5: Helpers see only assigned duties, not member directory
    view_circle_audit: false, // PRD §8: "No"
    view_own_audit: false,
    view_recipient_access_audit: false,
    edit_circle: false,
    manage_medications: false,
    view_medications: true,
    confirm_dose: true,
    manage_tasks: false,
    complete_task: true,
  },
  RECIPIENT: {
    manage_members: false,
    invite_member: false,
    remove_member: false,
    change_member_role: false,
    initiate_ownership_transfer: false,
    cancel_ownership_transfer: false,
    accept_ownership_transfer: false,
    reject_ownership_transfer: false,
    view_circle_overview: true,
    view_circle_settings: false,
    view_member_directory_full: false,
    view_member_roster_basic: true, // Can see who is participating in their care circle
    view_circle_audit: false,
    view_own_audit: true,
    view_recipient_access_audit: true, // PRD §7.7 & §8: Recipient accesses private-record access audit
    edit_circle: false,
    manage_medications: false,
    view_medications: true,
    confirm_dose: false,
    manage_tasks: false,
    complete_task: true,
  },
};

/**
 * Evaluates whether a role is authorized for an action.
 * Defaults strictly to false for any unknown role or action.
 */
export function can(role: CircleRole, action: CircleAction): boolean {
  const permissions = CIRCLE_PERMISSIONS[role];
  if (!permissions) return false;
  return permissions[action] ?? false;
}

/**
 * Generates the full set of display capabilities for the frontend UI.
 * Evaluated server-side to prevent exposing privileged UI controls.
 */
export function getRoleCapabilities(role: CircleRole): CircleCapabilities {
  return {
    canManageMembers: can(role, 'manage_members'),
    canInviteMembers: can(role, 'invite_member'),
    canRemoveMembers: can(role, 'remove_member'),
    canChangeRoles: can(role, 'change_member_role'),
    canInitiateTransfer: can(role, 'initiate_ownership_transfer'),
    canAcceptTransfer: can(role, 'accept_ownership_transfer'),
    canRejectTransfer: can(role, 'reject_ownership_transfer'),
    canCancelTransfer: can(role, 'cancel_ownership_transfer'),
    canViewCircleSettings: can(role, 'view_circle_settings'),
    canViewFullMemberDirectory: can(role, 'view_member_directory_full'),
    canViewBasicMemberRoster: can(role, 'view_member_roster_basic'),
    canViewCircleAudit: can(role, 'view_circle_audit'),
    canViewOwnAudit: can(role, 'view_own_audit'),
    canViewRecipientAudit: can(role, 'view_recipient_access_audit'),
    canEditCircle: can(role, 'edit_circle'),
    canManageMedications: can(role, 'manage_medications'),
    canViewMedications: can(role, 'view_medications'),
    canConfirmDose: can(role, 'confirm_dose'),
    canManageTasks: can(role, 'manage_tasks'),
    canCompleteTask: can(role, 'complete_task'),
  };
}
