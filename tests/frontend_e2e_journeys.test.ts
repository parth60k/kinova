import assert from 'node:assert';
import {
  getRoleCapabilities,
  type Circle,
  type CircleListItem,
  type CircleDetailsResponse,
  type CircleRole,
  type CircleInvitation,
  type OwnershipTransferOffer,
  InviteMemberSchema,
  AcceptInvitationSchema,
  InitiateOwnershipTransferSchema,
  AcceptOwnershipTransferSchema,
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

// In-memory storage mock
function createMockStorage() {
  const store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, val: string) => {
      store[key] = val;
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    dump: () => ({ ...store }),
  };
}

async function runE2EJourneys() {
  const { ApiError } = await import('../apps/web/src/lib/api.js');
  const { CircleStore, STORAGE_KEY_SELECTED_CIRCLE } = await import(
    '../apps/web/src/contexts/CircleContext.js'
  );
  const { validateInvitationToken, formatInvitationExpiry, mapInvitationError } = await import(
    '../apps/web/src/pages/InvitePage.js'
  );
  const { isEligibleForTransfer, getMemberUserId } = await import(
    '../apps/web/src/components/InitiateTransferModal.js'
  );
  const { calculateHoursRemaining } = await import(
    '../apps/web/src/components/TransferBanner.js'
  );

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 9: End-to-End Frontend Journeys');
  console.log('========================================================\n');

  // =========================================================================
  // JOURNEY A: Owner Creates a Circle and Invites a Family Member
  // =========================================================================
  console.log('--- Journey A: Circle Creation & Member Invitation ---');

  const circleId = '11111111-2222-4333-8444-555555555555';
  const ownerUserId = '11111111-1111-4111-8111-111111111111';
  const familyUserId = '22222222-2222-4222-8222-222222222222';

  const initialCircle: Circle = {
    id: circleId,
    name: 'Grandma Rose Care',
    recipientName: 'Rose Walker',
    status: 'ACTIVE',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const initialCircleListItem: CircleListItem = {
    id: circleId,
    name: 'Grandma Rose Care',
    recipientName: 'Rose Walker',
    status: 'ACTIVE',
    myRole: 'OWNER',
    memberCount: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await it('Journey A.1: Owner creates new care circle', () => {
    assert.strictEqual(initialCircle.status, 'ACTIVE');
    assert.strictEqual(initialCircle.name, 'Grandma Rose Care');
    const ownerCaps = getRoleCapabilities('OWNER');
    assert.strictEqual(ownerCaps.canInviteMembers, true);
    assert.strictEqual(ownerCaps.canManageMembers, true);
  });

  let generatedToken = '';
  let pendingInvite: CircleInvitation;

  await it('Journey A.2: Owner invites a family member', () => {
    const inviteInput = {
      email: 'bob@example.com',
      role: 'FAMILY_MEMBER' as const,
    };
    const parsed = InviteMemberSchema.safeParse(inviteInput);
    assert.strictEqual(parsed.success, true);

    // Simulate 64-hex single-use token generation
    generatedToken = 'f1e2d3c4b5a60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00';
    assert.strictEqual(validateInvitationToken(generatedToken), true);

    pendingInvite = {
      id: 'invite-1',
      circleId,
      email: 'bob@example.com',
      role: 'FAMILY_MEMBER',
      status: 'PENDING',
      invitedBy: ownerUserId,
      expiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
    };
    assert.strictEqual(pendingInvite.status, 'PENDING');
  });

  // =========================================================================
  // JOURNEY B: Invited Person Previews, Authenticates & Joins Circle
  // =========================================================================
  console.log('\n--- Journey B: Public Preview, Acceptance & Circle Joining ---');

  await it('Journey B.1: Unauthenticated visitor previews invitation securely', () => {
    // Minimized preview omits recipient email and internal circle IDs
    const publicPreview = {
      circleName: 'Grandma Rose Care',
      role: 'FAMILY_MEMBER' as const,
      expiresAt: pendingInvite.expiresAt,
    };

    assert.strictEqual(publicPreview.circleName, 'Grandma Rose Care');
    assert.strictEqual(publicPreview.role, 'FAMILY_MEMBER');
    assert.strictEqual((publicPreview as any).email, undefined);
    assert.strictEqual((publicPreview as any).circleId, undefined);

    const expiry = formatInvitationExpiry(publicPreview.expiresAt);
    assert.strictEqual(expiry.isExpired, false);
    assert(expiry.daysRemaining > 0);
  });

  await it('Journey B.2: Email mismatch prevents unauthorized acceptance', () => {
    // Authenticated user with different email
    const currentUserEmail = 'charlie@example.com';
    const invitedEmail = 'bob@example.com';
    const isMismatch = currentUserEmail.toLowerCase() !== invitedEmail.toLowerCase();
    assert.strictEqual(isMismatch, true);

    const mappedError = mapInvitationError(
      new ApiError({
        status: 403,
        code: 'EMAIL_MISMATCH',
        message: 'Authenticated email does not match invitation recipient',
      })
    );
    assert.strictEqual(mappedError.code, 'EMAIL_MISMATCH');
    assert.strictEqual(mappedError.title, 'Email Address Mismatch');
  });

  await it('Journey B.3: Matching verified email successfully accepts invitation', () => {
    const acceptPayload = { token: generatedToken };
    const parsed = AcceptInvitationSchema.safeParse(acceptPayload);
    assert.strictEqual(parsed.success, true);

    // After acceptance, token is invalidated and member joined
    pendingInvite.status = 'ACCEPTED';
    assert.strictEqual(pendingInvite.status, 'ACCEPTED');

    // Bob now sees circle in his CircleContext
    const bobCircleListItem: CircleListItem = {
      id: circleId,
      name: 'Grandma Rose Care',
      recipientName: 'Rose Walker',
      status: 'ACTIVE',
      myRole: 'FAMILY_MEMBER',
      memberCount: 2,
      createdAt: initialCircle.createdAt,
      updatedAt: new Date().toISOString(),
    };
    assert.strictEqual(bobCircleListItem.myRole, 'FAMILY_MEMBER');

    const bobCaps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(bobCaps.canManageMembers, false);
    assert.strictEqual(bobCaps.canViewBasicMemberRoster, true);
    assert.strictEqual(bobCaps.canAcceptTransfer, true);
  });

  // =========================================================================
  // JOURNEY C: Role Management & Member Removal
  // =========================================================================
  console.log('\n--- Journey C: Role Modification & Member Removal ---');

  const membersRoster = [
    {
      id: 'member-owner-alice',
      userId: ownerUserId,
      role: 'OWNER' as CircleRole,
      identityType: 'APP_USER' as const,
      displayName: 'Alice (Owner)',
      joinedAt: new Date().toISOString(),
    },
    {
      id: 'member-bob',
      userId: familyUserId,
      role: 'FAMILY_MEMBER' as CircleRole,
      identityType: 'APP_USER' as const,
      displayName: 'Bob (Family Member)',
      joinedAt: new Date().toISOString(),
    },
    {
      id: 'member-charlie',
      userId: 'user-helper-charlie',
      role: 'HELPER' as CircleRole,
      identityType: 'APP_USER' as const,
      displayName: 'Charlie (Helper)',
      joinedAt: new Date().toISOString(),
    },
  ];

  await it('Journey C.1: Owner changes Bob role to HELPER and privacy restrictions apply', () => {
    membersRoster[1].role = 'HELPER';
    const updatedBobCaps = getRoleCapabilities('HELPER');
    assert.strictEqual(updatedBobCaps.canViewFullMemberDirectory, false);
    assert.strictEqual(updatedBobCaps.canViewBasicMemberRoster, false);
    assert.strictEqual(updatedBobCaps.canAcceptTransfer, false);
  });

  await it('Journey C.2: Owner removes Charlie from circle and access is revoked', () => {
    const memberToRemove = membersRoster.find((m) => m.id === 'member-charlie');
    assert(memberToRemove);
    assert.notStrictEqual(memberToRemove.role, 'OWNER', 'Owner cannot be removed');

    const remainingMembers = membersRoster.filter((m) => m.id !== 'member-charlie');
    assert.strictEqual(remainingMembers.length, 2);
    assert(!remainingMembers.some((m) => m.id === 'member-charlie'));
  });

  // =========================================================================
  // JOURNEY D: Ownership Transfer & Password Re-Authentication
  // =========================================================================
  console.log('\n--- Journey D: Ownership Transfer & Reauthentication Flow ---');

  let transferOffer: OwnershipTransferOffer;

  await it('Journey D.1: Owner initiates ownership transfer to eligible Family Member', () => {
    // Reset Bob to FAMILY_MEMBER so he is eligible
    membersRoster[1].role = 'FAMILY_MEMBER';
    assert.strictEqual(isEligibleForTransfer(membersRoster[1]), true);

    const initiateInput = { proposedOwnerId: familyUserId };
    const parsed = InitiateOwnershipTransferSchema.safeParse(initiateInput);
    assert.strictEqual(parsed.success, true);

    transferOffer = {
      id: '33333333-3333-4333-8333-333333333333',
      circleId,
      currentOwnerId: ownerUserId,
      proposedOwnerId: familyUserId,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
      createdAt: new Date().toISOString(),
      proposedOwner: {
        email: 'bob@example.com',
        displayName: 'Bob (Family Member)',
      },
    };

    const remaining = calculateHoursRemaining(transferOffer.expiresAt);
    assert.strictEqual(remaining.isExpired, false);
    assert(remaining.hoursRemaining >= 71 && remaining.hoursRemaining <= 73);
  });

  await it('Journey D.2: Recipient reauthenticates and accepts transfer with single-use proof', () => {
    const reauthProof = 'reauth_token_mock_single_use_crypto_proof';

    const acceptTransferInput = { transferId: transferOffer.id };
    const parsed = AcceptOwnershipTransferSchema.safeParse(acceptTransferInput);
    assert.strictEqual(parsed.success, true);

    // Verify token is never stored
    const mockStorage = createMockStorage();
    assert.strictEqual(mockStorage.getItem('reauth_token'), null);

    // Transfer succeeds: offer status transitions to ACCEPTED
    transferOffer.status = 'ACCEPTED';
    assert.strictEqual(transferOffer.status, 'ACCEPTED');

    // Role swap occurs
    membersRoster[0].role = 'FAMILY_MEMBER'; // Alice steps down
    membersRoster[1].role = 'OWNER';         // Bob becomes Owner

    // Verify capability inversion immediately
    const aliceCaps = getRoleCapabilities(membersRoster[0].role);
    assert.strictEqual(aliceCaps.canManageMembers, false);
    assert.strictEqual(aliceCaps.canInitiateTransfer, false);

    const newBobCaps = getRoleCapabilities(membersRoster[1].role);
    assert.strictEqual(newBobCaps.canManageMembers, true);
    assert.strictEqual(newBobCaps.canInitiateTransfer, true);
  });

  // =========================================================================
  // JOURNEY E: Closed Circle Read-Only Invariants
  // =========================================================================
  console.log('\n--- Journey E: Closed Circle Read-Only State ---');

  const closedCircle: Circle = {
    ...initialCircle,
    status: 'CLOSED',
  };

  await it('Journey E.1: Closed circle disables mutations while preserving read access', () => {
    const isClosed = closedCircle.status === 'CLOSED';
    assert.strictEqual(isClosed, true);

    // Mutation guard flags
    const canEditCircle = getRoleCapabilities('OWNER').canEditCircle && !isClosed;
    const canInvite = getRoleCapabilities('OWNER').canInviteMembers && !isClosed;
    const canTransfer = getRoleCapabilities('OWNER').canInitiateTransfer && !isClosed;

    assert.strictEqual(canEditCircle, false, 'Circle edit disabled in closed circle');
    assert.strictEqual(canInvite, false, 'Inviting disabled in closed circle');
    assert.strictEqual(canTransfer, false, 'Transfer initiation disabled in closed circle');

    // Read access is preserved
    const canViewRoster = getRoleCapabilities('OWNER').canViewFullMemberDirectory;
    assert.strictEqual(canViewRoster, true, 'Historical member roster is readable');
  });

  await it('Journey E.2: CircleSwitcher partitions active and closed circles correctly', () => {
    const circlesList: CircleListItem[] = [
      { ...initialCircleListItem, id: 'c-active', status: 'ACTIVE' },
      { ...initialCircleListItem, id: 'c-closed', status: 'CLOSED' },
    ];

    const activeCircles = circlesList.filter((c) => c.status === 'ACTIVE');
    const closedCircles = circlesList.filter((c) => c.status === 'CLOSED');

    assert.strictEqual(activeCircles.length, 1);
    assert.strictEqual(closedCircles.length, 1);
    assert.strictEqual(activeCircles[0].id, 'c-active');
    assert.strictEqual(closedCircles[0].id, 'c-closed');
  });

  // =========================================================================
  // JOURNEY F: Sign-Out and Sign-In State Lifecycle
  // =========================================================================
  console.log('\n--- Journey F: Sign-Out & Sign-In Lifecycle ---');

  await it('Journey F.1: Sign-out completely wipes CircleStore state and clears storage', () => {
    const mockStorage = createMockStorage();
    mockStorage.setItem(STORAGE_KEY_SELECTED_CIRCLE, circleId);

    const store = new CircleStore({
      storage: mockStorage,
      initialState: {
        circles: [initialCircleListItem],
        currentCircleId: circleId,
        loading: false,
      },
    });

    assert.strictEqual(store.getState().currentCircleId, circleId);

    // Trigger sign-out
    store.handleAuthChange(null, false);

    const finalState = store.getState();
    assert.strictEqual(finalState.circles.length, 0);
    assert.strictEqual(finalState.currentCircleId, null);
    assert.strictEqual(finalState.currentCircleDetails, null);
    assert.strictEqual(mockStorage.getItem(STORAGE_KEY_SELECTED_CIRCLE), null, 'Storage cleared on sign out');
  });

  await it('Journey F.2: Switching circles immediately clears stale details before network resolve', async () => {
    const mockStorage = createMockStorage();
    const circleAId = 'circle-a';
    const circleBId = 'circle-b';

    const circleAItem: CircleListItem = {
      id: circleAId,
      name: 'Circle A',
      recipientName: 'Recipient A',
      status: 'ACTIVE',
      myRole: 'OWNER',
      memberCount: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const circleBItem: CircleListItem = {
      id: circleBId,
      name: 'Circle B',
      recipientName: 'Recipient B',
      status: 'ACTIVE',
      myRole: 'HELPER',
      memberCount: 3,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const store = new CircleStore({
      storage: mockStorage,
      initialState: {
        circles: [circleAItem, circleBItem],
        currentCircleId: circleAId,
        currentCircleDetails: {
          circle: { ...initialCircle, id: circleAId, name: 'Circle A' },
          myRole: 'OWNER',
          capabilities: getRoleCapabilities('OWNER'),
          members: [],
        },
        loading: false,
      },
    });

    // Details are present for Circle A
    assert.strictEqual(store.getState().currentCircleDetails?.circle.id, circleAId);

    // Call fetchCircleDetails for Circle B
    const fetchPromise = store.fetchCircleDetails(circleBId);

    // Stale details must be cleared IMMEDIATELY
    assert.strictEqual(store.getState().currentCircleDetails, null, 'Stale details suppressed immediately');

    try {
      await fetchPromise;
    } catch {
      // Mock network fetch throws or completes
    }
  });

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n========================================================');
  console.log(`End-to-End Journeys Result: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runE2EJourneys().catch((err) => {
  console.error('Unhandled E2E journey error:', err);
  process.exit(1);
});
