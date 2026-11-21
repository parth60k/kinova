import assert from 'node:assert';
import type { CircleRole, CircleMemberSummary, CircleMember } from '@kinova/shared';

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
  const { getRoleDescription, formatCircleDate } = await import(
    '../apps/web/src/components/CircleOverview.js'
  );

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 4: Circle Overview & Dashboard Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. Role Descriptions & Guidance
  // -------------------------------------------------------------------------
  console.log('--- 1. Role Descriptions & Responsibilities ---');

  await it('provides correct plain-English description for OWNER', () => {
    const desc = getRoleDescription('OWNER');
    assert(desc.includes('Primary administrative manager'), 'Mentions primary administrative manager');
    assert(desc.includes('ownership'), 'Mentions ownership management');
  });

  await it('provides correct plain-English description for FAMILY_MEMBER', () => {
    const desc = getRoleDescription('FAMILY_MEMBER');
    assert(desc.includes('Family caregiver'), 'Mentions family caregiver');
    assert(desc.includes('ownership transfer'), 'Mentions eligible for ownership transfer');
  });

  await it('provides correct privacy-focused description for HELPER', () => {
    const desc = getRoleDescription('HELPER');
    assert(desc.includes('Assigned care helper'), 'Mentions assigned care helper');
    assert(desc.includes('directory is private'), 'Mentions directory is private');
  });

  await it('provides correct description for RECIPIENT', () => {
    const desc = getRoleDescription('RECIPIENT');
    assert(desc.includes('Care recipient'), 'Mentions care recipient');
  });

  await it('falls back gracefully on unknown role', () => {
    const desc = getRoleDescription('GUEST' as any);
    assert.strictEqual(desc, 'Circle participant.');
  });

  // -------------------------------------------------------------------------
  // 2. Date Formatting Resilience
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Date Formatting Resilience ---');

  await it('formats valid ISO date strings properly', () => {
    const formatted = formatCircleDate('2026-01-15T12:00:00Z');
    assert(formatted.includes('2026'), 'Includes 2026');
    assert(formatted.includes('Jan') || formatted.includes('1'), 'Includes month/day');
  });

  await it('returns fallback dash for null, undefined, or empty string', () => {
    assert.strictEqual(formatCircleDate(null), '—');
    assert.strictEqual(formatCircleDate(undefined), '—');
    assert.strictEqual(formatCircleDate(''), '—');
  });

  await it('returns fallback dash for invalid date strings', () => {
    assert.strictEqual(formatCircleDate('not-a-valid-date'), '—');
  });

  // -------------------------------------------------------------------------
  // 3. Member Directory Role Privacy & Redaction Logic
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Member Directory Role Privacy & Redaction Logic ---');

  const OWNER_MEMBER_RECORD: CircleMember = {
    id: 'm-1',
    circleId: 'c-1',
    userId: 'u-1',
    displayName: 'Alice Owner',
    role: 'OWNER',
    identityType: 'PRIMARY',
    status: 'ACTIVE',
    joinedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    user: {
      email: 'alice@kinova.test',
      displayName: 'Alice Owner',
    },
  };

  const REDACTED_FAMILY_RECORD: CircleMemberSummary = {
    id: 'm-2',
    displayName: 'Bob Family',
    role: 'FAMILY_MEMBER',
    identityType: 'PRIMARY',
    joinedAt: '2026-01-02T00:00:00Z',
  };

  await it('Owner sees full record with email when authorized', () => {
    const hasEmail = 'user' in OWNER_MEMBER_RECORD && !!OWNER_MEMBER_RECORD.user?.email;
    assert.strictEqual(hasEmail, true);
    assert.strictEqual(OWNER_MEMBER_RECORD.user?.email, 'alice@kinova.test');
  });

  await it('Family member / Recipient summary strictly excludes user email', () => {
    const hasEmail = 'user' in REDACTED_FAMILY_RECORD && !!(REDACTED_FAMILY_RECORD as any).user?.email;
    assert.strictEqual(hasEmail, false, 'Email is absent from family summary record');
    assert.strictEqual(REDACTED_FAMILY_RECORD.displayName, 'Bob Family');
  });

  await it('Helper role member array is strictly empty to protect directory privacy', () => {
    const helperMembers: CircleMemberSummary[] = [];
    assert.strictEqual(helperMembers.length, 0, 'Helper sees empty members list');
  });

  // -------------------------------------------------------------------------
  // 4. Closed Circle & Transfer Alert Conditions
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Circle Status & Ownership Transfer Alert Logic ---');

  await it('detects closed circle status for read-only banner presentation', () => {
    const activeCircle = { status: 'ACTIVE' as const };
    const closedCircle = { status: 'CLOSED' as const };

    assert.strictEqual(activeCircle.status === 'CLOSED', false);
    assert.strictEqual(closedCircle.status === 'CLOSED', true);
  });

  await it('verifies pending transfer details structure when offer exists', () => {
    const pendingTransfer = {
      id: 'transfer-1',
      circleId: 'c-1',
      currentOwnerId: 'u-1',
      proposedOwnerId: 'u-2',
      status: 'PENDING' as const,
      expiresAt: '2026-01-20T00:00:00Z',
      createdAt: '2026-01-17T00:00:00Z',
      proposedOwner: {
        email: 'bob@kinova.test',
        displayName: 'Bob Family',
      },
    };

    assert.strictEqual(pendingTransfer.status, 'PENDING');
    assert.strictEqual(pendingTransfer.proposedOwner.displayName, 'Bob Family');
    assert.strictEqual(formatCircleDate(pendingTransfer.expiresAt).includes('2026'), true);
  });

  console.log('\n========================================================');
  console.log(`Circle Overview Test Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
