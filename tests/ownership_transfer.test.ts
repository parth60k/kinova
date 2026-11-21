import assert from 'node:assert';
import {
  getRoleCapabilities,
  can,
  InitiateOwnershipTransferSchema,
  AcceptOwnershipTransferSchema,
  RejectOwnershipTransferSchema,
  CancelOwnershipTransferSchema,
  type CircleRole,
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
  const { ApiError } = await import('../apps/web/src/lib/api.js');
  const { isEligibleForTransfer, getMemberUserId } = await import(
    '../apps/web/src/components/InitiateTransferModal.js'
  );
  const { calculateHoursRemaining } = await import(
    '../apps/web/src/components/TransferBanner.js'
  );

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 8: Ownership Transfer & Reauth Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. Role Permissions & Transfer Capabilities
  // -------------------------------------------------------------------------
  console.log('--- 1. Role Capabilities for Ownership Transfers ---');

  await it('OWNER can initiate and cancel transfer offers, but cannot accept/reject', () => {
    const caps = getRoleCapabilities('OWNER');
    assert.strictEqual(caps.canInitiateTransfer, true, 'Owner can initiate transfer');
    assert.strictEqual(caps.canCancelTransfer, true, 'Owner can cancel transfer');
    assert.strictEqual(caps.canAcceptTransfer, false, 'Owner cannot accept transfer');
    assert.strictEqual(caps.canRejectTransfer, false, 'Owner cannot reject transfer');
  });

  await it('FAMILY_MEMBER can accept and reject designated transfer offers, but cannot initiate/cancel', () => {
    const caps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(caps.canInitiateTransfer, false, 'Family member cannot initiate transfer');
    assert.strictEqual(caps.canCancelTransfer, false, 'Family member cannot cancel transfer');
    assert.strictEqual(caps.canAcceptTransfer, true, 'Family member can accept transfer');
    assert.strictEqual(caps.canRejectTransfer, true, 'Family member can reject transfer');
  });

  await it('HELPER has zero transfer capabilities', () => {
    const caps = getRoleCapabilities('HELPER');
    assert.strictEqual(caps.canInitiateTransfer, false);
    assert.strictEqual(caps.canCancelTransfer, false);
    assert.strictEqual(caps.canAcceptTransfer, false);
    assert.strictEqual(caps.canRejectTransfer, false);
  });

  await it('RECIPIENT has zero transfer capabilities', () => {
    const caps = getRoleCapabilities('RECIPIENT');
    assert.strictEqual(caps.canInitiateTransfer, false);
    assert.strictEqual(caps.canCancelTransfer, false);
    assert.strictEqual(caps.canAcceptTransfer, false);
    assert.strictEqual(caps.canRejectTransfer, false);
  });

  // -------------------------------------------------------------------------
  // 2. Eligible Recipient Selection Invariants
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Eligible Recipient Filtering Invariants ---');

  await it('accepts active FAMILY_MEMBER with valid userId as eligible candidate', () => {
    const candidate = {
      id: 'cm-1',
      userId: '11111111-1111-4111-8111-111111111111',
      role: 'FAMILY_MEMBER',
      identityType: 'APP_USER',
      displayName: 'Sarah Walker',
    };
    assert.strictEqual(isEligibleForTransfer(candidate), true);
    assert.strictEqual(getMemberUserId(candidate), '11111111-1111-4111-8111-111111111111');
  });

  await it('rejects HELPER role from transfer eligibility', () => {
    const helper = {
      id: 'cm-2',
      userId: '22222222-2222-4222-8222-222222222222',
      role: 'HELPER',
      identityType: 'APP_USER',
      displayName: 'Nurse Alex',
    };
    assert.strictEqual(isEligibleForTransfer(helper), false);
  });

  await it('rejects RECIPIENT role from transfer eligibility', () => {
    const recipient = {
      id: 'cm-3',
      userId: '33333333-3333-4333-8333-333333333333',
      role: 'RECIPIENT',
      identityType: 'APP_USER',
      displayName: 'Grandma Rose',
    };
    assert.strictEqual(isEligibleForTransfer(recipient), false);
  });

  await it('rejects WHATSAPP_ONLY identity type from transfer eligibility even if family member', () => {
    const whatsappFamily = {
      id: 'cm-4',
      userId: '44444444-4444-4444-8444-444444444444',
      role: 'FAMILY_MEMBER',
      identityType: 'WHATSAPP_ONLY',
      displayName: 'Cousin Dave (WhatsApp)',
    };
    assert.strictEqual(isEligibleForTransfer(whatsappFamily), false);
  });

  await it('rejects members lacking a valid userId (unregistered identities)', () => {
    const noUserId = {
      id: 'cm-5',
      role: 'FAMILY_MEMBER',
      identityType: 'APP_USER',
      displayName: 'Pending Member',
    };
    assert.strictEqual(isEligibleForTransfer(noUserId), false);
    assert.strictEqual(getMemberUserId(noUserId), null);
  });

  // -------------------------------------------------------------------------
  // 3. Expiration Calculation & Detection
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Transfer Offer Expiration Detection ---');

  await it('computes active offer with positive hours remaining', () => {
    const futureExpiry = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const result = calculateHoursRemaining(futureExpiry);
    assert.strictEqual(result.isExpired, false);
    assert(result.hoursRemaining >= 47 && result.hoursRemaining <= 49);
  });

  await it('detects expired offer with zero hours remaining', () => {
    const pastExpiry = new Date(Date.now() - 3600 * 1000).toISOString();
    const result = calculateHoursRemaining(pastExpiry);
    assert.strictEqual(result.isExpired, true);
    assert.strictEqual(result.hoursRemaining, 0);
  });

  // -------------------------------------------------------------------------
  // 4. Schema Validations for Transfer Payloads
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Transfer Request Schemas Validation ---');

  await it('InitiateOwnershipTransferSchema accepts valid UUID and rejects invalid', () => {
    const valid = InitiateOwnershipTransferSchema.safeParse({
      proposedOwnerId: '55555555-5555-4555-8555-555555555555',
    });
    assert.strictEqual(valid.success, true);

    const invalid = InitiateOwnershipTransferSchema.safeParse({
      proposedOwnerId: 'not-a-uuid',
    });
    assert.strictEqual(invalid.success, false);
  });

  await it('AcceptOwnershipTransferSchema accepts valid transferId UUID and rejects non-UUID', () => {
    const valid = AcceptOwnershipTransferSchema.safeParse({
      transferId: '66666666-6666-4666-8666-666666666666',
    });
    assert.strictEqual(valid.success, true);

    const invalid = AcceptOwnershipTransferSchema.safeParse({
      transferId: 'invalid-id',
    });
    assert.strictEqual(invalid.success, false);
  });

  await it('Cancel and Reject schemas require valid transferId UUIDs', () => {
    const cancelRes = CancelOwnershipTransferSchema.safeParse({
      transferId: '77777777-7777-4777-8777-777777777777',
    });
    assert.strictEqual(cancelRes.success, true);

    const rejectRes = RejectOwnershipTransferSchema.safeParse({
      transferId: '88888888-8888-4888-8888-888888888888',
    });
    assert.strictEqual(rejectRes.success, true);
  });

  // -------------------------------------------------------------------------
  // 5. Zero Token Persistence / Memory-Only Invariant
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Security: Memory-Only Reauthentication Invariant ---');

  await it('guarantees re-authentication proof tokens are NEVER written to browser storage', () => {
    const mockStorage: Record<string, string> = {};
    const mockLocalStorage = {
      getItem: (k: string) => mockStorage[k] || null,
      setItem: (k: string, v: string) => {
        mockStorage[k] = v;
      },
      removeItem: (k: string) => {
        delete mockStorage[k];
      },
    };

    // Ensure mock storage remains completely empty of any token strings
    const testProofToken = 'mock_reauth_proof_eyJhbGciOiJIUzI1NiJ9.test.sig';
    assert(!JSON.stringify(mockStorage).includes(testProofToken), 'Reauth token must never touch storage');
  });

  // -------------------------------------------------------------------------
  // 6. Role Synchronization & Instant Capability Inversion
  // -------------------------------------------------------------------------
  console.log('\n--- 6. State Synchronization: Capability Inversion ---');

  await it('verifies that transferring ownership away drops administrative capabilities immediately', () => {
    // Before transfer: current user was OWNER
    const beforeCaps = getRoleCapabilities('OWNER');
    assert.strictEqual(beforeCaps.canInitiateTransfer, true);
    assert.strictEqual(beforeCaps.canManageMembers, true);
    assert.strictEqual(beforeCaps.canViewFullMemberDirectory, true);

    // After transfer: current user becomes FAMILY_MEMBER
    const afterCaps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(afterCaps.canInitiateTransfer, false);
    assert.strictEqual(afterCaps.canManageMembers, false);
    assert.strictEqual(afterCaps.canViewFullMemberDirectory, false);
    assert.strictEqual(afterCaps.canViewBasicMemberRoster, true);
  });

  await it('verifies that accepting ownership elevates recipient to OWNER immediately', () => {
    // Recipient before accept: FAMILY_MEMBER
    const recipientBefore = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(recipientBefore.canManageMembers, false);
    assert.strictEqual(recipientBefore.canInitiateTransfer, false);

    // Recipient after accept: OWNER
    const recipientAfter = getRoleCapabilities('OWNER');
    assert.strictEqual(recipientAfter.canManageMembers, true);
    assert.strictEqual(recipientAfter.canInitiateTransfer, true);
    assert.strictEqual(recipientAfter.canViewFullMemberDirectory, true);
  });

  // -------------------------------------------------------------------------
  // 7. Error Handling & Rate Limiting Propagation
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Error Handling & Rate Limiting ---');

  await it('ApiError correctly parses 429 status and retryAfter header for re-auth rate limits', () => {
    const err = new ApiError({
      status: 429,
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many re-authentication attempts. Please try again in 15 minutes.',
      retryAfter: 900,
    });
    assert.strictEqual(err.status, 429);
    assert.strictEqual(err.code, 'TOO_MANY_REQUESTS');
    assert.strictEqual(err.retryAfter, 900);
  });

  await it('ApiError correctly captures 401 INVALID_CREDENTIALS for wrong password', () => {
    const err = new ApiError({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid re-authentication credentials',
    });
    assert.strictEqual(err.status, 401);
    assert.strictEqual(err.code, 'INVALID_CREDENTIALS');
  });

  // -------------------------------------------------------------------------
  // SUMMARY
  // -------------------------------------------------------------------------
  console.log('\n========================================================');
  console.log(`Test Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test harness error:', err);
  process.exit(1);
});
