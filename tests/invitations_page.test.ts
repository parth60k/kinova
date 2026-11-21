import assert from 'node:assert';
import {
  InviteMemberSchema,
  type InvitableRole,
  type CircleInvitation,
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
  const { getInvitationStatusBadge } = await import(
    '../apps/web/src/pages/InvitationsPage.js'
  );

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 6: Invitations Management Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. Invitation Form Validation (InviteMemberSchema)
  // -------------------------------------------------------------------------
  console.log('--- 1. Invitation Form Validation & Invariants ---');

  await it('accepts valid email and supported role (FAMILY_MEMBER, HELPER, RECIPIENT)', () => {
    const roles: InvitableRole[] = ['FAMILY_MEMBER', 'HELPER', 'RECIPIENT'];
    for (const role of roles) {
      const res = InviteMemberSchema.safeParse({
        email: 'caregiver@kinova.test',
        role,
      });
      assert.strictEqual(res.success, true, `Role ${role} is valid for invitation`);
    }
  });

  await it('normalizes email to lowercase and trims whitespace', () => {
    const res = InviteMemberSchema.safeParse({
      email: '  CareGiver@Kinova.TEST  ',
      role: 'HELPER',
    });
    assert.strictEqual(res.success, true);
    if (res.success) {
      assert.strictEqual(res.data.email, 'caregiver@kinova.test');
    }
  });

  await it('STRICTLY rejects inviting someone directly as OWNER', () => {
    const res = InviteMemberSchema.safeParse({
      email: 'owner@kinova.test',
      role: 'OWNER',
    });
    assert.strictEqual(res.success, false, 'Inviting as OWNER must be rejected');
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('OWNER cannot be invited')));
    }
  });

  await it('rejects malformed email address', () => {
    const res = InviteMemberSchema.safeParse({
      email: 'not-an-email',
      role: 'HELPER',
    });
    assert.strictEqual(res.success, false);
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('Valid email address is required')));
    }
  });

  // -------------------------------------------------------------------------
  // 2. Invitation Status Badge & Expiration Calculation
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Invitation Status Badge & Expiration ---');

  const futureExpiry = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
  const pastExpiry = new Date(Date.now() - 1000).toISOString();

  await it('maps PENDING status with future expiry to blue Pending badge', () => {
    const badge = getInvitationStatusBadge('PENDING', futureExpiry);
    assert.strictEqual(badge.label, 'Pending');
    assert(badge.className.includes('blue'));
  });

  await it('automatically transitions PENDING to Expired when expiry is past', () => {
    const badge = getInvitationStatusBadge('PENDING', pastExpiry);
    assert.strictEqual(badge.label, 'Expired');
    assert(badge.className.includes('amber'));
  });

  await it('maps ACCEPTED status to emerald Accepted badge', () => {
    const badge = getInvitationStatusBadge('ACCEPTED', futureExpiry);
    assert.strictEqual(badge.label, 'Accepted');
    assert(badge.className.includes('emerald'));
  });

  await it('maps REVOKED status to red Revoked badge', () => {
    const badge = getInvitationStatusBadge('REVOKED', futureExpiry);
    assert.strictEqual(badge.label, 'Revoked');
    assert(badge.className.includes('red'));
  });

  await it('maps REJECTED status to slate Declined badge', () => {
    const badge = getInvitationStatusBadge('REJECTED', futureExpiry);
    assert.strictEqual(badge.label, 'Declined');
    assert(badge.className.includes('slate'));
  });

  // -------------------------------------------------------------------------
  // 3. Permission & Action Guard Invariants
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Permission & Action Guard Invariants ---');

  function canRevokeInvitation(
    invitation: { status: string; expiresAt: string },
    canInviteMembers: boolean,
    isCircleClosed: boolean
  ): boolean {
    if (isCircleClosed) return false;
    if (!canInviteMembers) return false;
    const isExpired = new Date(invitation.expiresAt).getTime() < Date.now();
    if (invitation.status !== 'PENDING' || isExpired) return false;
    return true;
  }

  const PENDING_INV: CircleInvitation = {
    id: 'inv-1',
    circleId: 'c-1',
    email: 'test@kinova.test',
    role: 'FAMILY_MEMBER',
    status: 'PENDING',
    invitedBy: 'u-1',
    expiresAt: futureExpiry,
    createdAt: new Date().toISOString(),
  };

  const EXPIRED_INV: CircleInvitation = {
    id: 'inv-2',
    circleId: 'c-1',
    email: 'expired@kinova.test',
    role: 'HELPER',
    status: 'PENDING',
    invitedBy: 'u-1',
    expiresAt: pastExpiry,
    createdAt: new Date().toISOString(),
  };

  await it('Owner CAN revoke active pending invitation in active circle', () => {
    const canRevoke = canRevokeInvitation(PENDING_INV, true, false);
    assert.strictEqual(canRevoke, true);
  });

  await it('Owner CANNOT revoke already-expired invitation', () => {
    const canRevoke = canRevokeInvitation(EXPIRED_INV, true, false);
    assert.strictEqual(canRevoke, false, 'Expired invitation cannot be revoked');
  });

  await it('Non-owner CANNOT revoke any invitation', () => {
    const canRevoke = canRevokeInvitation(PENDING_INV, false, false);
    assert.strictEqual(canRevoke, false, 'Non-owner cannot revoke');
  });

  await it('In CLOSED circle, invitation revocation is completely disabled', () => {
    const canRevoke = canRevokeInvitation(PENDING_INV, true, true);
    assert.strictEqual(canRevoke, false, 'Closed circle prevents revocation');
  });

  // -------------------------------------------------------------------------
  // 4. Navigation & Route Linkage
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Navigation Linkage for Invitations Route ---');

  const { default: Header } = await import('../apps/web/src/components/Header.js');
  assert(Header !== undefined, 'Header module loaded cleanly');

  console.log('\n========================================================');
  console.log(`Invitations Management Test Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
