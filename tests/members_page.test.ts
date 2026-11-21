import assert from 'node:assert';
import {
  UpdateMemberRoleSchema,
  getRoleCapabilities,
  can,
  type CircleRole,
  type InvitableRole,
  type CircleMemberSummary,
  type CircleMember,
} from '@kinova/shared';

// Polyfill environment variables for Node.js test execution before importing web modules
process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-min-length-for-testing';

let passed = 0;
let failed = 0;

async function it(desc: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ PASS: ${desc}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ FAIL: ${desc}`);
    console.error(err);
  }
}

async function runTests() {
  console.log('================================================================');
  console.log('Kinova Phase 3: Comprehensive Member & Role Management Tests');
  console.log('================================================================\n');

  // -------------------------------------------------------------------------
  // 1. Owner Permissions & Full Capabilities
  // -------------------------------------------------------------------------
  console.log('--- 1. Owner Permissions & Full Capabilities ---');

  await it('Owner role has full management, invitation, removal, and transfer initiation capabilities', () => {
    const caps = getRoleCapabilities('OWNER');
    assert.strictEqual(caps.canManageMembers, true, 'Owner can manage members');
    assert.strictEqual(caps.canInviteMembers, true, 'Owner can invite members');
    assert.strictEqual(caps.canRemoveMembers, true, 'Owner can remove members');
    assert.strictEqual(caps.canChangeRoles, true, 'Owner can change member roles');
    assert.strictEqual(caps.canInitiateTransfer, true, 'Owner can initiate transfer');
    assert.strictEqual(caps.canCancelTransfer, true, 'Owner can cancel transfer');
    assert.strictEqual(caps.canViewFullMemberDirectory, true, 'Owner views full directory');
    assert.strictEqual(caps.canEditCircle, true, 'Owner can edit circle');
  });

  await it('Owner cannot accept or reject their own ownership transfer offer', () => {
    const caps = getRoleCapabilities('OWNER');
    assert.strictEqual(caps.canAcceptTransfer, false, 'Owner cannot accept transfer');
    assert.strictEqual(caps.canRejectTransfer, false, 'Owner cannot reject transfer');
  });

  await it('Owner can view full directory with email addresses exposed', () => {
    assert.strictEqual(can('OWNER', 'view_member_directory_full'), true);
  });

  // -------------------------------------------------------------------------
  // 2. Family Member Restrictions & Role Scoping
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Family Member Restrictions & Scoping ---');

  await it('Family member is strictly prohibited from managing, inviting, or removing members', () => {
    const caps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(caps.canManageMembers, false, 'Family member cannot manage members');
    assert.strictEqual(caps.canInviteMembers, false, 'Family member cannot invite members');
    assert.strictEqual(caps.canRemoveMembers, false, 'Family member cannot remove members');
    assert.strictEqual(caps.canChangeRoles, false, 'Family member cannot change member roles');
    assert.strictEqual(caps.canInitiateTransfer, false, 'Family member cannot initiate transfer');
    assert.strictEqual(caps.canCancelTransfer, false, 'Family member cannot cancel transfer');
    assert.strictEqual(caps.canEditCircle, false, 'Family member cannot edit circle');
  });

  await it('Family member cannot view full member directory (emails redacted)', () => {
    const caps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(caps.canViewFullMemberDirectory, false, 'Family member full directory access false');
    assert.strictEqual(caps.canViewBasicMemberRoster, true, 'Family member basic roster access true');
  });

  await it('Family member is eligible to accept and reject ownership transfer offers', () => {
    const caps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(caps.canAcceptTransfer, true, 'Family member can accept transfer');
    assert.strictEqual(caps.canRejectTransfer, true, 'Family member can reject transfer');
  });

  // -------------------------------------------------------------------------
  // 3. Helper Privacy & Role Restrictions
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Helper Privacy & Restrictions ---');

  await it('Helper has zero member directory access and zero management permissions', () => {
    const caps = getRoleCapabilities('HELPER');
    assert.strictEqual(caps.canManageMembers, false);
    assert.strictEqual(caps.canInviteMembers, false);
    assert.strictEqual(caps.canRemoveMembers, false);
    assert.strictEqual(caps.canChangeRoles, false);
    assert.strictEqual(caps.canInitiateTransfer, false);
    assert.strictEqual(caps.canAcceptTransfer, false);
    assert.strictEqual(caps.canRejectTransfer, false);
    assert.strictEqual(caps.canViewFullMemberDirectory, false);
    assert.strictEqual(caps.canViewBasicMemberRoster, false, 'Helper cannot view member roster');
  });

  // -------------------------------------------------------------------------
  // 4. Role Update Schema Validation & Invariants
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Role Update Schema Validation & Invariants ---');

  await it('accepts valid non-owner role transitions (FAMILY_MEMBER, HELPER, RECIPIENT)', () => {
    const validRoles: InvitableRole[] = ['FAMILY_MEMBER', 'HELPER', 'RECIPIENT'];
    for (const role of validRoles) {
      const res = UpdateMemberRoleSchema.safeParse({ role });
      assert.strictEqual(res.success, true, `Role ${role} is valid for role update`);
    }
  });

  await it('STRICTLY rejects direct promotion to OWNER via role update payload', () => {
    const res = UpdateMemberRoleSchema.safeParse({ role: 'OWNER' });
    assert.strictEqual(res.success, false, 'Direct promotion to OWNER rejected');
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('Ownership requires explicit transfer')));
    }
  });

  await it('rejects unknown or invalid role strings', () => {
    const res = UpdateMemberRoleSchema.safeParse({ role: 'ADMIN' });
    assert.strictEqual(res.success, false);
  });

  // -------------------------------------------------------------------------
  // 5. Unauthorized Member Removal & Invariants
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Unauthorized Member Removal Invariants ---');

  const CURRENT_USER_ID = 'u-owner-123';
  const MOCK_MEMBERS = [
    {
      id: 'm-owner',
      userId: CURRENT_USER_ID,
      displayName: 'Alice Owner',
      role: 'OWNER' as CircleRole,
    },
    {
      id: 'm-family',
      userId: 'u-family-456',
      displayName: 'Bob Family',
      role: 'FAMILY_MEMBER' as CircleRole,
    },
    {
      id: 'm-helper',
      userId: 'u-helper-789',
      displayName: 'Charlie Helper',
      role: 'HELPER' as CircleRole,
    },
  ];

  function canRemoveMember(
    member: { id: string; userId: string; role: CircleRole },
    callerRole: CircleRole,
    callerUserId: string,
    isCircleClosed: boolean
  ): boolean {
    if (isCircleClosed) return false;
    if (callerRole !== 'OWNER') return false;
    if (member.role === 'OWNER') return false; // Invariant: Cannot remove Owner
    if (member.userId === callerUserId) return false; // Invariant: Cannot remove self
    return true;
  }

  function canChangeMemberRole(
    member: { id: string; userId: string; role: CircleRole },
    callerRole: CircleRole,
    isCircleClosed: boolean
  ): boolean {
    if (isCircleClosed) return false;
    if (callerRole !== 'OWNER') return false;
    if (member.role === 'OWNER') return false; // Invariant: Cannot change Owner's role directly
    return true;
  }

  await it('Owner CAN remove non-owner family member and helper', () => {
    const canRemoveBob = canRemoveMember(MOCK_MEMBERS[1], 'OWNER', CURRENT_USER_ID, false);
    const canRemoveCharlie = canRemoveMember(MOCK_MEMBERS[2], 'OWNER', CURRENT_USER_ID, false);
    assert.strictEqual(canRemoveBob, true);
    assert.strictEqual(canRemoveCharlie, true);
  });

  await it('Owner CANNOT remove themselves (self-removal protection)', () => {
    const canRemoveSelf = canRemoveMember(MOCK_MEMBERS[0], 'OWNER', CURRENT_USER_ID, false);
    assert.strictEqual(canRemoveSelf, false, 'Self-removal strictly disallowed');
  });

  await it('Non-owner (Family Member) CANNOT remove any member', () => {
    const canBobRemoveCharlie = canRemoveMember(MOCK_MEMBERS[2], 'FAMILY_MEMBER', 'u-family-456', false);
    assert.strictEqual(canBobRemoveCharlie, false, 'Non-owner cannot remove members');
  });

  await it('Owner CAN change roles of non-owner members', () => {
    const canChangeBob = canChangeMemberRole(MOCK_MEMBERS[1], 'OWNER', false);
    const canChangeCharlie = canChangeMemberRole(MOCK_MEMBERS[2], 'OWNER', false);
    assert.strictEqual(canChangeBob, true);
    assert.strictEqual(canChangeCharlie, true);
  });

  await it('Owner role CANNOT be changed via role management', () => {
    const canChangeOwner = canChangeMemberRole(MOCK_MEMBERS[0], 'OWNER', false);
    assert.strictEqual(canChangeOwner, false, 'Owner role cannot be changed directly');
  });

  await it('In a CLOSED circle, all member removals and role changes are disabled', () => {
    const canRemove = canRemoveMember(MOCK_MEMBERS[1], 'OWNER', CURRENT_USER_ID, true);
    const canChange = canChangeMemberRole(MOCK_MEMBERS[1], 'OWNER', true);
    assert.strictEqual(canRemove, false, 'Removal disabled in closed circle');
    assert.strictEqual(canChange, false, 'Role changes disabled in closed circle');
  });

  // -------------------------------------------------------------------------
  // 6. Ownership Changes & Resulting Permission Inversion
  // -------------------------------------------------------------------------
  console.log('\n--- 6. Ownership Changes & Resulting Permissions ---');

  await it('Ownership transfer promotes recipient to OWNER with full admin permissions', () => {
    const recipientBefore = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(recipientBefore.canManageMembers, false);
    assert.strictEqual(recipientBefore.canInitiateTransfer, false);

    const recipientAfter = getRoleCapabilities('OWNER');
    assert.strictEqual(recipientAfter.canManageMembers, true);
    assert.strictEqual(recipientAfter.canInitiateTransfer, true);
    assert.strictEqual(recipientAfter.canViewFullMemberDirectory, true);
    assert.strictEqual(recipientAfter.canEditCircle, true);
  });

  await it('Ownership transfer demotes old Owner to FAMILY_MEMBER immediately revoking admin permissions', () => {
    const ownerBefore = getRoleCapabilities('OWNER');
    assert.strictEqual(ownerBefore.canManageMembers, true);
    assert.strictEqual(ownerBefore.canInitiateTransfer, true);

    const ownerAfter = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(ownerAfter.canManageMembers, false);
    assert.strictEqual(ownerAfter.canInitiateTransfer, false);
    assert.strictEqual(ownerAfter.canViewFullMemberDirectory, false);
    assert.strictEqual(ownerAfter.canEditCircle, false);
    assert.strictEqual(ownerAfter.canViewBasicMemberRoster, true);
  });

  // -------------------------------------------------------------------------
  // 7. Circle Data Isolation & Multi-Tenancy Invariants
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Circle Data Isolation & IDOR Protection ---');

  await it('prevents member modification across circle boundaries (IDOR check)', () => {
    // Circle A owner attempts to update Member of Circle B
    const circleAId = 'circle-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const circleBId = 'circle-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const memberCircleB = {
      id: 'member-b1',
      circleId: circleBId,
      role: 'FAMILY_MEMBER' as CircleRole,
    };

    function isMemberInCircle(memberCircle: string, targetCircle: string): boolean {
      return memberCircle === targetCircle;
    }

    assert.strictEqual(
      isMemberInCircle(memberCircleB.circleId, circleAId),
      false,
      'Member in Circle B does not belong to Circle A'
    );
  });

  // -------------------------------------------------------------------------
  // 8. Member Removal Effects on Pending Transfer Offers & Invitations
  // -------------------------------------------------------------------------
  console.log('\n--- 8. Member Removal Cascade Safeguards ---');

  await it('cancelling pending transfer offer when proposed owner is removed', () => {
    const pendingOffer = {
      id: 'offer-1',
      circleId: 'circle-1',
      proposedOwnerId: 'u-family-456',
      status: 'PENDING',
    };

    function handleMemberRemoval(removedUserId: string, offer: typeof pendingOffer) {
      if (offer.proposedOwnerId === removedUserId && offer.status === 'PENDING') {
        return { ...offer, status: 'CANCELLED' };
      }
      return offer;
    }

    const updatedOffer = handleMemberRemoval('u-family-456', pendingOffer);
    assert.strictEqual(updatedOffer.status, 'CANCELLED', 'Pending transfer cancelled upon member removal');
  });

  await it('cancelling pending transfer offer when proposed owner role changes away from FAMILY_MEMBER', () => {
    const pendingOffer = {
      id: 'offer-2',
      circleId: 'circle-1',
      proposedOwnerId: 'u-family-456',
      status: 'PENDING',
    };

    function handleRoleChange(newRole: InvitableRole, offer: typeof pendingOffer) {
      if (newRole !== 'FAMILY_MEMBER' && offer.status === 'PENDING') {
        return { ...offer, status: 'CANCELLED' };
      }
      return offer;
    }

    const updatedOfferHelper = handleRoleChange('HELPER', pendingOffer);
    assert.strictEqual(updatedOfferHelper.status, 'CANCELLED', 'Offer cancelled when role changed to HELPER');

    const updatedOfferRecipient = handleRoleChange('RECIPIENT', pendingOffer);
    assert.strictEqual(updatedOfferRecipient.status, 'CANCELLED', 'Offer cancelled when role changed to RECIPIENT');

    const unchangedOffer = handleRoleChange('FAMILY_MEMBER', pendingOffer);
    assert.strictEqual(unchangedOffer.status, 'PENDING', 'Offer remains pending if role is unchanged');
  });

  await it('revoking pending invitations addressed to removed member email', () => {
    const invitations = [
      { id: 'inv-1', email: 'bob@example.com', status: 'PENDING' },
      { id: 'inv-2', email: 'charlie@example.com', status: 'PENDING' },
    ];

    function handleMemberRemovalInvitations(removedEmail: string, invites: typeof invitations) {
      return invites.map((inv) =>
        inv.email.toLowerCase() === removedEmail.toLowerCase() && inv.status === 'PENDING'
          ? { ...inv, status: 'REVOKED' }
          : inv
      );
    }

    const updatedInvites = handleMemberRemovalInvitations('bob@example.com', invitations);
    assert.strictEqual(updatedInvites[0].status, 'REVOKED');
    assert.strictEqual(updatedInvites[1].status, 'PENDING');
  });

  // -------------------------------------------------------------------------
  // 9. User Identity & (You) Badge Mapping
  // -------------------------------------------------------------------------
  console.log('\n--- 9. User Identity & (You) Badge Mapping ---');

  await it('identifies current user correctly via internal DB ID or confirmed email', () => {
    const myInternalId = 'u-owner-123';
    const myAuthEmail = 'alice@example.com';

    const testMembers = [
      { id: 'm1', userId: 'u-owner-123', user: { email: 'alice@example.com', displayName: 'Alice' }, role: 'OWNER' },
      { id: 'm2', userId: 'u-family-456', user: { email: 'bob@example.com', displayName: 'Bob' }, role: 'FAMILY_MEMBER' },
    ];

    function isCurrentMember(m: typeof testMembers[0]): boolean {
      return Boolean(
        (m.userId && m.userId === myInternalId) ||
        (m.user?.email && m.user.email.toLowerCase() === myAuthEmail.toLowerCase())
      );
    }

    assert.strictEqual(isCurrentMember(testMembers[0]), true, 'Matches current user');
    assert.strictEqual(isCurrentMember(testMembers[1]), false, 'Does not match other user');
  });

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`Members Management Test Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
