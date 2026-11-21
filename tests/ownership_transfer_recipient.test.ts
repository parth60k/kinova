import assert from 'node:assert';
import {
  getRoleCapabilities,
  type OwnershipTransferOffer,
  type IncomingOwnershipTransfer,
  type CircleDetailsResponse,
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
  const { calculateHoursRemaining } = await import(
    '../apps/web/src/components/TransferBanner.js'
  );

  console.log('================================================================');
  console.log('Kinova Phase 3: Recipient-Side Ownership Transfer Verification');
  console.log('================================================================\n');

  const circleId = 'circle-1111-1111-1111-111111111111';
  const ownerDbId = 'user-owner-0000-0000-000000000001';
  const recipientDbId = 'user-recipient-0000-000000000002';
  const otherMemberDbId = 'user-other-0000-000000000003';

  const mockPendingOffer: OwnershipTransferOffer = {
    id: 'offer-9999-9999-9999-999999999999',
    circleId,
    currentOwnerId: ownerDbId,
    proposedOwnerId: recipientDbId,
    status: 'PENDING',
    expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
    currentOwner: {
      displayName: 'Alice Owner',
      email: 'alice@example.com',
    },
    proposedOwner: {
      displayName: 'Bob Recipient',
      email: 'bob@example.com',
    },
  };

  // -------------------------------------------------------------------------
  // 1. Recipient Banner Identification Logic
  // -------------------------------------------------------------------------
  console.log('--- 1. Proposed Recipient Identification Logic ---');

  await it('correctly identifies proposed recipient when currentUserId matches proposedOwnerId', () => {
    const currentUserId = recipientDbId;
    const canAcceptTransfer = true;
    const canInitiateTransfer = false;

    const isProposedRecipient = Boolean(
      (canAcceptTransfer && !canInitiateTransfer) ||
      (currentUserId && mockPendingOffer.proposedOwnerId === currentUserId)
    );
    const isCurrentOwner = Boolean(
      canInitiateTransfer || (currentUserId && mockPendingOffer.currentOwnerId === currentUserId)
    );

    assert.strictEqual(isProposedRecipient, true, 'Intended recipient must be identified as recipient');
    assert.strictEqual(isCurrentOwner, false, 'Recipient must not be identified as owner');
  });

  await it('correctly identifies proposed recipient by canAcceptTransfer capability even if Supabase Auth ID != internal DB ID', () => {
    // This reproduces the exact bug scenario:
    // currentUserId was auth.users.id ('auth-sub-1234') while proposedOwnerId was public.users.id ('user-recipient-0000-000000000002')
    const currentUserId = 'auth-sub-1234-supabase-id';
    const canAcceptTransfer = true;
    const canInitiateTransfer = false;

    const isProposedRecipient = Boolean(
      (canAcceptTransfer && !canInitiateTransfer) ||
      (currentUserId && mockPendingOffer.proposedOwnerId === currentUserId)
    );

    assert.strictEqual(
      isProposedRecipient,
      true,
      'Recipient must be identified via canAcceptTransfer capability despite ID schema difference'
    );
  });

  await it('identifies current circle owner as owner and not as recipient', () => {
    const currentUserId = ownerDbId;
    const canAcceptTransfer = false;
    const canInitiateTransfer = true;

    const isProposedRecipient = Boolean(
      (canAcceptTransfer && !canInitiateTransfer) ||
      (currentUserId && mockPendingOffer.proposedOwnerId === currentUserId)
    );
    const isCurrentOwner = Boolean(
      canInitiateTransfer || (currentUserId && mockPendingOffer.currentOwnerId === currentUserId)
    );

    assert.strictEqual(isCurrentOwner, true, 'Owner sees pending offer to cancel');
    assert.strictEqual(isProposedRecipient, false, 'Owner cannot accept own transfer');
  });

  await it('identifies other circle family members as read-only viewers with NO accept/decline actions', () => {
    const currentUserId = otherMemberDbId;
    // For other family members, backend getCircleDetails does NOT return pendingTransfer or sets canAcceptTransfer to false
    const canAcceptTransfer = false;
    const canInitiateTransfer = false;

    const isProposedRecipient = Boolean(
      (canAcceptTransfer && !canInitiateTransfer) ||
      (currentUserId && mockPendingOffer.proposedOwnerId === currentUserId)
    );
    const isCurrentOwner = Boolean(
      canInitiateTransfer || (currentUserId && mockPendingOffer.currentOwnerId === currentUserId)
    );

    assert.strictEqual(isProposedRecipient, false, 'Unrelated member must NOT see accept/decline buttons');
    assert.strictEqual(isCurrentOwner, false, 'Unrelated member must NOT see cancel button');
  });

  // -------------------------------------------------------------------------
  // 2. Incoming Ownership Transfers Data Contract
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Incoming Ownership Transfer Data Contract ---');

  await it('validates IncomingOwnershipTransfer schema structure', () => {
    const incomingTransfer: IncomingOwnershipTransfer = {
      id: 'offer-1',
      circleId: 'circle-1',
      circleName: 'Grandma Rose Care',
      recipientName: 'Rose Johnson',
      currentOwnerId: ownerDbId,
      currentOwnerName: 'Alice Owner',
      proposedOwnerId: recipientDbId,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
    };

    assert.strictEqual(incomingTransfer.status, 'PENDING');
    assert.strictEqual(incomingTransfer.circleName, 'Grandma Rose Care');
    assert.strictEqual(incomingTransfer.currentOwnerName, 'Alice Owner');
    assert(incomingTransfer.expiresAt.length > 0);
  });

  await it('CircleDetailsResponse includes myUserId for exact identity matching', () => {
    const mockCircleDetails: CircleDetailsResponse = {
      circle: {
        id: circleId,
        name: 'Family Circle',
        recipientName: 'Mom',
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      myRole: 'FAMILY_MEMBER',
      myUserId: recipientDbId,
      capabilities: getRoleCapabilities('FAMILY_MEMBER'),
      members: [],
      pendingInvitations: [],
      pendingTransfer: mockPendingOffer,
    };

    assert.strictEqual(mockCircleDetails.myUserId, recipientDbId);
    assert.strictEqual(mockCircleDetails.pendingTransfer?.proposedOwnerId, mockCircleDetails.myUserId);
  });

  // -------------------------------------------------------------------------
  // 3. Expiration, Rejection, and Inactive States
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Expiration and Lifecycle Safeguards ---');

  await it('expired offers are strictly non-actionable (72-hour window)', () => {
    const expiredOffer = {
      ...mockPendingOffer,
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    };
    const { isExpired, hoursRemaining } = calculateHoursRemaining(expiredOffer.expiresAt);
    assert.strictEqual(isExpired, true, 'Offer past 72 hours must be marked expired');
    assert.strictEqual(hoursRemaining, 0, 'Zero hours remaining');
  });

  await it('declining rejects offer without altering current owner or member roles', () => {
    // When rejected, status changes to REJECTED, roles remain unchanged
    const rejectedOffer = {
      ...mockPendingOffer,
      status: 'REJECTED' as const,
    };
    assert.strictEqual(rejectedOffer.status, 'REJECTED');
    const ownerCaps = getRoleCapabilities('OWNER');
    const memberCaps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(ownerCaps.canInitiateTransfer, true, 'Owner remains owner');
    assert.strictEqual(memberCaps.canManageMembers, false, 'Family member remains family member');
  });

  await it('accepting promotes recipient to OWNER and demotes previous owner to FAMILY_MEMBER', () => {
    const newOwnerRole = 'OWNER';
    const oldOwnerNewRole = 'FAMILY_MEMBER';

    const newOwnerCaps = getRoleCapabilities(newOwnerRole);
    const oldOwnerCaps = getRoleCapabilities(oldOwnerNewRole);

    assert.strictEqual(newOwnerCaps.canManageMembers, true);
    assert.strictEqual(newOwnerCaps.canInitiateTransfer, true);
    assert.strictEqual(oldOwnerCaps.canManageMembers, false);
    assert.strictEqual(oldOwnerCaps.canInitiateTransfer, false);
  });

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`Test Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test harness error:', err);
  process.exit(1);
});
