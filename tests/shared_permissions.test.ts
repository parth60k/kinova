// ============================================================================
// Phase 2 Step 1 Verification: Permission Matrix & Schema Unit Tests
// Tests can(), getRoleCapabilities(), strict Zod input schemas, and invariants.
// ============================================================================

import {
  can,
  getRoleCapabilities,
  CIRCLE_ROLES,
  INVITABLE_ROLES,
  MEMBER_IDENTITY_TYPES,
  AUDIT_ACTIONS,
  CreateCircleSchema,
  InviteMemberSchema,
  UpdateMemberRoleSchema,
  AcceptInvitationSchema,
  InitiateOwnershipTransferSchema,
  AcceptOwnershipTransferSchema,
  RejectOwnershipTransferSchema,
  CancelOwnershipTransferSchema,
  type CircleRole,
  type CircleAction,
} from '../packages/shared/src/index.js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✅ PASS: ${message}`);
  } else {
    failed++;
    console.error(`  ❌ FAIL: ${message}`);
  }
}

console.log('--- 1. Invariants & Identity Type Separation (PRD §5) ---');
assert(CIRCLE_ROLES.length === 4, 'CIRCLE_ROLES contains exactly 4 roles');
assert(
  !(CIRCLE_ROLES as readonly string[]).includes('WHATSAPP_ONLY'),
  'WHATSAPP_ONLY is NOT a circle role'
);
assert(
  (MEMBER_IDENTITY_TYPES as readonly string[]).includes('WHATSAPP_ONLY'),
  'WHATSAPP_ONLY is defined as a MemberIdentityType'
);
assert(
  !(INVITABLE_ROLES as readonly string[]).includes('OWNER'),
  'OWNER cannot be directly invited'
);

console.log('\n--- 2. Default to Deny Behavior ---');
assert(can('UNKNOWN_ROLE' as any, 'view_circle_overview') === false, 'can() denies unknown role');
assert(can('OWNER', 'unknown_action' as any) === false, 'can() denies unknown action');
assert(can('' as any, '' as any) === false, 'can() denies empty string inputs');

console.log('\n--- 3. Role Permissions: OWNER (PRD §5, §5.1, §8) ---');
assert(can('OWNER', 'manage_members') === true, 'Owner CAN manage members');
assert(can('OWNER', 'invite_member') === true, 'Owner CAN invite members');
assert(can('OWNER', 'remove_member') === true, 'Owner CAN remove members');
assert(can('OWNER', 'change_member_role') === true, 'Owner CAN change member roles');
assert(can('OWNER', 'initiate_ownership_transfer') === true, 'Owner CAN initiate ownership transfer');
assert(can('OWNER', 'cancel_ownership_transfer') === true, 'Owner CAN cancel pending ownership transfer');
assert(can('OWNER', 'accept_ownership_transfer') === false, 'Owner CANNOT accept ownership transfer (already Owner)');
assert(can('OWNER', 'reject_ownership_transfer') === false, 'Owner CANNOT reject ownership transfer');
assert(can('OWNER', 'view_circle_overview') === true, 'Owner CAN view circle overview');
assert(can('OWNER', 'view_circle_settings') === true, 'Owner CAN view circle settings');
assert(can('OWNER', 'view_member_directory_full') === true, 'Owner CAN view full member directory with emails');
assert(can('OWNER', 'view_member_roster_basic') === true, 'Owner CAN view basic member roster');
assert(can('OWNER', 'view_circle_audit') === true, 'Owner CAN view circle administrative audit');
assert(can('OWNER', 'view_own_audit') === true, 'Owner CAN view own audit actions');
assert(can('OWNER', 'view_recipient_access_audit') === false, 'Owner CANNOT view recipient-private access audit');
assert(can('OWNER', 'edit_circle') === true, 'Owner CAN edit circle details');

console.log('\n--- 4. Role Permissions: FAMILY_MEMBER (PRD §5, §5.1, §8) ---');
assert(can('FAMILY_MEMBER', 'manage_members') === false, 'Family Member CANNOT manage members');
assert(can('FAMILY_MEMBER', 'invite_member') === false, 'Family Member CANNOT invite members');
assert(can('FAMILY_MEMBER', 'remove_member') === false, 'Family Member CANNOT remove members');
assert(can('FAMILY_MEMBER', 'change_member_role') === false, 'Family Member CANNOT change member roles');
assert(can('FAMILY_MEMBER', 'initiate_ownership_transfer') === false, 'Family Member CANNOT initiate ownership transfer');
assert(can('FAMILY_MEMBER', 'cancel_ownership_transfer') === false, 'Family Member CANNOT cancel ownership transfer');
assert(can('FAMILY_MEMBER', 'accept_ownership_transfer') === true, 'Family Member CAN accept designated ownership transfer');
assert(can('FAMILY_MEMBER', 'reject_ownership_transfer') === true, 'Family Member CAN reject designated ownership transfer');
assert(can('FAMILY_MEMBER', 'view_circle_overview') === true, 'Family Member CAN view circle overview');
assert(can('FAMILY_MEMBER', 'view_circle_settings') === false, 'Family Member CANNOT view circle settings');
assert(can('FAMILY_MEMBER', 'view_member_directory_full') === false, 'Family Member CANNOT view full member directory (emails redacted)');
assert(can('FAMILY_MEMBER', 'view_member_roster_basic') === true, 'Family Member CAN view basic caregiver roster');
assert(can('FAMILY_MEMBER', 'view_circle_audit') === false, 'Family Member CANNOT view circle-wide audit');
assert(can('FAMILY_MEMBER', 'view_own_audit') === true, 'Family Member CAN view own audit actions');
assert(can('FAMILY_MEMBER', 'view_recipient_access_audit') === false, 'Family Member CANNOT view recipient private audit');
assert(can('FAMILY_MEMBER', 'edit_circle') === false, 'Family Member CANNOT edit circle');

console.log('\n--- 5. Role Permissions: HELPER (PRD §5, §8) ---');
assert(can('HELPER', 'manage_members') === false, 'Helper CANNOT manage members');
assert(can('HELPER', 'invite_member') === false, 'Helper CANNOT invite members');
assert(can('HELPER', 'remove_member') === false, 'Helper CANNOT remove members');
assert(can('HELPER', 'change_member_role') === false, 'Helper CANNOT change member roles');
assert(can('HELPER', 'initiate_ownership_transfer') === false, 'Helper CANNOT initiate ownership transfer');
assert(can('HELPER', 'cancel_ownership_transfer') === false, 'Helper CANNOT cancel ownership transfer');
assert(can('HELPER', 'accept_ownership_transfer') === false, 'Helper CANNOT accept ownership transfer');
assert(can('HELPER', 'reject_ownership_transfer') === false, 'Helper CANNOT reject ownership transfer');
assert(can('HELPER', 'view_circle_overview') === true, 'Helper CAN view circle overview (care recipient name)');
assert(can('HELPER', 'view_circle_settings') === false, 'Helper CANNOT view circle settings');
assert(can('HELPER', 'view_member_directory_full') === false, 'Helper CANNOT view member directory');
assert(can('HELPER', 'view_member_roster_basic') === false, 'Helper CANNOT browse member roster (assigned care duties only)');
assert(can('HELPER', 'view_circle_audit') === false, 'Helper CANNOT view circle audit');
assert(can('HELPER', 'view_own_audit') === false, 'Helper CANNOT view audit');
assert(can('HELPER', 'view_recipient_access_audit') === false, 'Helper CANNOT view recipient private audit');
assert(can('HELPER', 'edit_circle') === false, 'Helper CANNOT edit circle');

console.log('\n--- 6. Role Permissions: RECIPIENT (PRD §5, §7.7, §8) ---');
assert(can('RECIPIENT', 'manage_members') === false, 'Recipient CANNOT manage members');
assert(can('RECIPIENT', 'invite_member') === false, 'Recipient CANNOT invite members');
assert(can('RECIPIENT', 'remove_member') === false, 'Recipient CANNOT remove members');
assert(can('RECIPIENT', 'change_member_role') === false, 'Recipient CANNOT change member roles');
assert(can('RECIPIENT', 'initiate_ownership_transfer') === false, 'Recipient CANNOT initiate ownership transfer');
assert(can('RECIPIENT', 'cancel_ownership_transfer') === false, 'Recipient CANNOT cancel ownership transfer');
assert(can('RECIPIENT', 'accept_ownership_transfer') === false, 'Recipient CANNOT accept ownership transfer');
assert(can('RECIPIENT', 'reject_ownership_transfer') === false, 'Recipient CANNOT reject ownership transfer');
assert(can('RECIPIENT', 'view_circle_overview') === true, 'Recipient CAN view circle overview');
assert(can('RECIPIENT', 'view_circle_settings') === false, 'Recipient CANNOT view circle settings');
assert(can('RECIPIENT', 'view_member_directory_full') === false, 'Recipient CANNOT view full member directory');
assert(can('RECIPIENT', 'view_member_roster_basic') === true, 'Recipient CAN view caregiver roster');
assert(can('RECIPIENT', 'view_circle_audit') === false, 'Recipient CANNOT view circle-wide administrative audit');
assert(can('RECIPIENT', 'view_own_audit') === true, 'Recipient CAN view own audit actions');
assert(can('RECIPIENT', 'view_recipient_access_audit') === true, 'Recipient CAN view recipient-private access audit');
assert(can('RECIPIENT', 'edit_circle') === false, 'Recipient CANNOT edit circle');

console.log('\n--- 7. Capabilities Resolver ---');
const ownerCaps = getRoleCapabilities('OWNER');
assert(ownerCaps.canManageMembers === true, 'ownerCaps: canManageMembers true');
assert(ownerCaps.canViewCircleAudit === true, 'ownerCaps: canViewCircleAudit true');
assert(ownerCaps.canViewFullMemberDirectory === true, 'ownerCaps: canViewFullMemberDirectory true');

const helperCaps = getRoleCapabilities('HELPER');
assert(helperCaps.canManageMembers === false, 'helperCaps: canManageMembers false');
assert(helperCaps.canViewCircleAudit === false, 'helperCaps: canViewCircleAudit false');
assert(helperCaps.canViewFullMemberDirectory === false, 'helperCaps: canViewFullMemberDirectory false');
assert(helperCaps.canViewBasicMemberRoster === false, 'helperCaps: canViewBasicMemberRoster false');

console.log('\n--- 8. Strict Schema Validation (Rejecting Unexpected Fields & Formats) ---');
// CreateCircleSchema
assert(
  CreateCircleSchema.safeParse({ name: 'Mom Care', recipientName: 'Margaret' }).success === true,
  'CreateCircleSchema accepts valid input'
);
assert(
  CreateCircleSchema.safeParse({ name: 'Mom Care', recipientName: 'Margaret', role: 'OWNER' }).success === false,
  'CreateCircleSchema rejects unexpected field (role)'
);

// InviteMemberSchema
assert(
  InviteMemberSchema.safeParse({ email: 'nurse@example.com', role: 'HELPER' }).success === true,
  'InviteMemberSchema accepts HELPER'
);
assert(
  InviteMemberSchema.safeParse({ email: 'owner@example.com', role: 'OWNER' }).success === false,
  'InviteMemberSchema STRICTLY rejects inviting as OWNER'
);
assert(
  InviteMemberSchema.safeParse({ email: 'nurse@example.com', role: 'HELPER', extra: 123 }).success === false,
  'InviteMemberSchema rejects unexpected fields'
);

// UpdateMemberRoleSchema
assert(
  UpdateMemberRoleSchema.safeParse({ role: 'FAMILY_MEMBER' }).success === true,
  'UpdateMemberRoleSchema accepts FAMILY_MEMBER'
);
assert(
  UpdateMemberRoleSchema.safeParse({ role: 'OWNER' }).success === false,
  'UpdateMemberRoleSchema STRICTLY rejects promoting directly to OWNER'
);

// AcceptInvitationSchema - Exactly 64 hex characters (32 bytes entropy)
const valid64Hex = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
assert(
  AcceptInvitationSchema.safeParse({ token: valid64Hex }).success === true,
  'AcceptInvitationSchema accepts valid 64-char hex token'
);
assert(
  AcceptInvitationSchema.safeParse({ token: 'too_short_token' }).success === false,
  'AcceptInvitationSchema rejects short token'
);
assert(
  AcceptInvitationSchema.safeParse({ token: valid64Hex + 'extra' }).success === false,
  'AcceptInvitationSchema rejects token longer than 64 characters'
);
assert(
  AcceptInvitationSchema.safeParse({ token: 'g'.repeat(64) }).success === false,
  'AcceptInvitationSchema rejects non-hex characters'
);

// Ownership Transfer Schemas (Initiate, Accept, Reject, Cancel)
const validUuid = '123e4567-e89b-12d3-a456-426614174000';
assert(
  InitiateOwnershipTransferSchema.safeParse({ proposedOwnerId: validUuid }).success === true,
  'InitiateOwnershipTransferSchema accepts valid UUID'
);
assert(
  AcceptOwnershipTransferSchema.safeParse({ transferId: validUuid }).success === true,
  'AcceptOwnershipTransferSchema accepts valid UUID'
);
assert(
  RejectOwnershipTransferSchema.safeParse({ transferId: validUuid }).success === true,
  'RejectOwnershipTransferSchema accepts valid UUID'
);
assert(
  CancelOwnershipTransferSchema.safeParse({ transferId: validUuid }).success === true,
  'CancelOwnershipTransferSchema accepts valid UUID'
);
assert(
  AcceptOwnershipTransferSchema.safeParse({ transferId: 'invalid' }).success === false,
  'AcceptOwnershipTransferSchema rejects non-UUID'
);

console.log('\n--- 9. Audit Action Types Completeness ---');
assert((AUDIT_ACTIONS as readonly string[]).includes('CIRCLE_UPDATED'), 'Audit includes circle updated');
assert((AUDIT_ACTIONS as readonly string[]).includes('OWNERSHIP_TRANSFER_REQUESTED'), 'Audit includes transfer requested');
assert((AUDIT_ACTIONS as readonly string[]).includes('OWNERSHIP_TRANSFER_ACCEPTED'), 'Audit includes transfer accepted');
assert((AUDIT_ACTIONS as readonly string[]).includes('OWNERSHIP_TRANSFER_REJECTED'), 'Audit includes transfer rejected');
assert((AUDIT_ACTIONS as readonly string[]).includes('OWNERSHIP_TRANSFER_CANCELLED'), 'Audit includes transfer cancelled');
assert((AUDIT_ACTIONS as readonly string[]).includes('OWNERSHIP_TRANSFER_EXPIRED'), 'Audit includes transfer expired');
assert((AUDIT_ACTIONS as readonly string[]).includes('INVITATION_EXPIRED'), 'Audit includes invitation expired');

console.log('\n========================================================');
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log('========================================================');

if (failed > 0) {
  process.exit(1);
}
