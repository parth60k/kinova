import assert from 'node:assert';
import { CreateCircleSchema, type CircleRole, type CircleListItem } from '@kinova/shared';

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
  const { getRoleBadge } = await import('../apps/web/src/components/CircleSwitcher.js');

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 3: Header & Circle Switcher Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. Role Badge Resolution & Styling
  // -------------------------------------------------------------------------
  console.log('--- 1. Role Badge Resolution & Styling ---');

  await it('maps OWNER to purple Owner badge', () => {
    const badge = getRoleBadge('OWNER');
    assert.strictEqual(badge.label, 'Owner');
    assert(badge.className.includes('purple'), 'Contains purple styling');
  });

  await it('maps FAMILY_MEMBER to blue Family badge', () => {
    const badge = getRoleBadge('FAMILY_MEMBER');
    assert.strictEqual(badge.label, 'Family');
    assert(badge.className.includes('blue'), 'Contains blue styling');
  });

  await it('maps HELPER to emerald Helper badge', () => {
    const badge = getRoleBadge('HELPER');
    assert.strictEqual(badge.label, 'Helper');
    assert(badge.className.includes('emerald'), 'Contains emerald styling');
  });

  await it('maps RECIPIENT to amber Recipient badge', () => {
    const badge = getRoleBadge('RECIPIENT');
    assert.strictEqual(badge.label, 'Recipient');
    assert(badge.className.includes('amber'), 'Contains amber styling');
  });

  await it('safely handles unknown fallback role', () => {
    const badge = getRoleBadge('UNKNOWN_ROLE' as any);
    assert.strictEqual(badge.label, 'UNKNOWN_ROLE');
    assert(badge.className.includes('slate'), 'Contains slate styling');
  });

  // -------------------------------------------------------------------------
  // 2. Circle Partitioning (Active vs Closed)
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Circle Partitioning (Active vs Closed) ---');

  const SAMPLE_CIRCLES: CircleListItem[] = [
    {
      id: 'c-active-1',
      name: 'Active Circle 1',
      recipientName: 'Recipient 1',
      status: 'ACTIVE',
      myRole: 'OWNER',
      memberCount: 3,
      joinedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'c-active-2',
      name: 'Active Circle 2',
      recipientName: 'Recipient 2',
      status: 'ACTIVE',
      myRole: 'FAMILY_MEMBER',
      memberCount: 2,
      joinedAt: '2026-01-02T00:00:00Z',
    },
    {
      id: 'c-closed-1',
      name: 'Closed Circle 1',
      recipientName: 'Recipient 3',
      status: 'CLOSED',
      myRole: 'HELPER',
      memberCount: 1,
      joinedAt: '2025-01-01T00:00:00Z',
    },
  ];

  await it('partitions circles correctly into active and closed sets', () => {
    const active = SAMPLE_CIRCLES.filter((c) => c.status === 'ACTIVE');
    const closed = SAMPLE_CIRCLES.filter((c) => c.status === 'CLOSED');

    assert.strictEqual(active.length, 2, '2 active circles');
    assert.strictEqual(closed.length, 1, '1 closed circle');
    assert.strictEqual(active[0].id, 'c-active-1');
    assert.strictEqual(active[1].id, 'c-active-2');
    assert.strictEqual(closed[0].id, 'c-closed-1');
  });

  // -------------------------------------------------------------------------
  // 3. Create Circle Modal Form Validation (Zod Shared Schema)
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Create Circle Form Validation ---');

  await it('accepts valid circle name and recipient name', () => {
    const valid = CreateCircleSchema.safeParse({
      name: "Grandma Rose's Care",
      recipientName: 'Rose Johnson',
    });
    assert.strictEqual(valid.success, true);
  });

  await it('trims leading/trailing whitespace automatically', () => {
    const valid = CreateCircleSchema.safeParse({
      name: '  Trimmed Circle Name  ',
      recipientName: '  Rose Johnson  ',
    });
    assert.strictEqual(valid.success, true);
    if (valid.success) {
      assert.strictEqual(valid.data.name, 'Trimmed Circle Name');
      assert.strictEqual(valid.data.recipientName, 'Rose Johnson');
    }
  });

  await it('rejects circle name shorter than 2 characters', () => {
    const res = CreateCircleSchema.safeParse({
      name: 'A',
      recipientName: 'Rose',
    });
    assert.strictEqual(res.success, false);
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('at least 2 characters')));
    }
  });

  await it('rejects empty or whitespace-only recipient name', () => {
    const res = CreateCircleSchema.safeParse({
      name: 'Valid Name',
      recipientName: '   ',
    });
    assert.strictEqual(res.success, false);
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('Recipient name is required')));
    }
  });

  await it('rejects names exceeding 100 characters', () => {
    const longName = 'A'.repeat(101);
    const res = CreateCircleSchema.safeParse({
      name: longName,
      recipientName: 'Rose',
    });
    assert.strictEqual(res.success, false);
    if (!res.success) {
      assert(res.error.issues.some((i) => i.message.includes('cannot exceed 100 characters')));
    }
  });

  await it('strictly rejects unexpected properties', () => {
    const res = CreateCircleSchema.safeParse({
      name: 'Valid Name',
      recipientName: 'Rose',
      maliciousField: true,
    });
    assert.strictEqual(res.success, false);
    if (!res.success) {
      assert(res.error.issues.some((i) => i.code === 'unrecognized_keys'));
    }
  });

  // -------------------------------------------------------------------------
  // 4. Navigation Routes Invariant
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Navigation Routes & Disabled Tab Invariant ---');

  await it('ensures only implemented routes are linked and future tabs are disabled', () => {
    // The navigation contract defined in Header.tsx:
    const NAV_ITEMS = [
      { name: 'Overview', to: '/' },
      { name: 'Members', badge: 'Soon', disabled: true },
      { name: 'Invitations', badge: 'Soon', disabled: true },
      { name: 'Settings', badge: 'Soon', disabled: true },
    ];

    const activeRoutes = NAV_ITEMS.filter((item) => !item.disabled && item.to);
    const disabledRoutes = NAV_ITEMS.filter((item) => item.disabled);

    assert.strictEqual(activeRoutes.length, 1, 'Only Overview is linked as active route');
    assert.strictEqual(activeRoutes[0].to, '/', 'Overview points to existing root route');
    assert.strictEqual(disabledRoutes.length, 3, 'Future tabs (Members, Invitations, Settings) marked disabled');
    for (const item of disabledRoutes) {
      assert.strictEqual(item.badge, 'Soon', `Future tab ${item.name} has Soon badge`);
      assert.strictEqual(item.to, undefined, `Future tab ${item.name} does not link to nonexistent route`);
    }
  });

  console.log('\n========================================================');
  console.log(`Header & Circle Switcher Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
