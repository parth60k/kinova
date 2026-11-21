import assert from 'node:assert';
import type {
  CircleListItem,
  CircleDetailsResponse,
  Circle,
  CircleRole,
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

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  clear(): void {
    this.map.clear();
  }
}

// Mock Entities
const CIRCLE_1: CircleListItem = {
  id: 'circle-1111-1111-1111',
  name: 'Circle 1 — Grandma Care',
  recipientName: 'Grandma Rose',
  status: 'ACTIVE',
  myRole: 'OWNER',
  memberCount: 3,
  joinedAt: '2026-01-01T00:00:00Z',
};

const CIRCLE_2: CircleListItem = {
  id: 'circle-2222-2222-2222',
  name: 'Circle 2 — Grandpa Care',
  recipientName: 'Grandpa John',
  status: 'ACTIVE',
  myRole: 'FAMILY_MEMBER',
  memberCount: 2,
  joinedAt: '2026-01-02T00:00:00Z',
};

const CIRCLE_CLOSED: CircleListItem = {
  id: 'circle-3333-3333-3333',
  name: 'Circle 3 — Closed Circle',
  recipientName: 'Aunt May',
  status: 'CLOSED',
  myRole: 'HELPER',
  memberCount: 1,
  joinedAt: '2025-01-01T00:00:00Z',
};

function createMockDetails(circleItem: CircleListItem): CircleDetailsResponse {
  return {
    circle: {
      id: circleItem.id,
      name: circleItem.name,
      recipientName: circleItem.recipientName,
      status: circleItem.status,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    myRole: circleItem.myRole,
    capabilities: {
      canManageMembers: circleItem.myRole === 'OWNER',
      canInviteMembers: circleItem.myRole === 'OWNER',
      canRemoveMembers: circleItem.myRole === 'OWNER',
      canChangeMemberRoles: circleItem.myRole === 'OWNER',
      canInitiateOwnershipTransfer: circleItem.myRole === 'OWNER',
      canCancelOwnershipTransfer: circleItem.myRole === 'OWNER',
      canAcceptOwnershipTransfer: circleItem.myRole === 'FAMILY_MEMBER',
      canRejectOwnershipTransfer: circleItem.myRole === 'FAMILY_MEMBER',
      canViewCircleOverview: true,
      canViewCircleSettings: circleItem.myRole === 'OWNER',
      canViewFullMemberDirectory: circleItem.myRole === 'OWNER',
      canViewBasicMemberRoster: circleItem.myRole !== 'HELPER',
      canViewCircleAudit: circleItem.myRole === 'OWNER',
      canViewOwnAuditActions: true,
      canViewRecipientPrivateAudit: false,
      canEditCircle: circleItem.myRole === 'OWNER',
    },
    members: [
      {
        id: 'member-1',
        userId: 'u1',
        name: 'User 1',
        email: 'u1@kinova.test',
        role: circleItem.myRole,
      },
    ],
  };
}

async function runTests() {
  const { api } = await import('../apps/web/src/lib/api.js');
  const { CircleStore, STORAGE_KEY_SELECTED_CIRCLE } = await import(
    '../apps/web/src/contexts/CircleContext.js'
  );

  console.log('========================================================');
  console.log('Kinova Phase 3 Step 2: CircleContext & State Tests');
  console.log('========================================================\n');

  // -------------------------------------------------------------------------
  // 1. Initial Circle Loading
  // -------------------------------------------------------------------------
  console.log('--- 1. Initial Circle Loading ---');

  await it('loads circle list and auto-selects first active circle when storage is empty', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_1.id ? CIRCLE_1 : CIRCLE_2),
    });

    // Simulate login
    store.handleAuthChange({ id: 'u1' }, false);

    // Wait for async load
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.loading, false, 'loading is false');
    assert.strictEqual(state.detailsLoading, false, 'detailsLoading is false');
    assert.strictEqual(state.circles.length, 2, '2 circles loaded');
    assert.strictEqual(state.currentCircleId, CIRCLE_1.id, 'Circle 1 auto-selected');
    assert.strictEqual(state.currentCircle?.id, CIRCLE_1.id, 'currentCircle matches');
    assert.strictEqual(state.currentCircleDetails?.circle.id, CIRCLE_1.id, 'Details for Circle 1 loaded');
    assert.strictEqual(state.error, null, 'No error');
    assert.strictEqual(
      storage.getItem(STORAGE_KEY_SELECTED_CIRCLE),
      CIRCLE_1.id,
      'Storage persisted selection'
    );
  });

  // -------------------------------------------------------------------------
  // 2. No Circles / Empty State
  // -------------------------------------------------------------------------
  console.log('\n--- 2. No Circles / Empty State ---');

  await it('handles empty circle list: currentCircleId remains null and clears storage', async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, 'legacy-stale-id');
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [],
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.loading, false);
    assert.strictEqual(state.circles.length, 0);
    assert.strictEqual(state.currentCircleId, null);
    assert.strictEqual(state.currentCircle, null);
    assert.strictEqual(state.currentCircleDetails, null);
    assert.strictEqual(state.error, null);
    assert.strictEqual(
      storage.getItem(STORAGE_KEY_SELECTED_CIRCLE),
      null,
      'Storage cleared on empty circles'
    );
  });

  // -------------------------------------------------------------------------
  // 3. Restoring a Valid Selection
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Restoring a Valid Selection ---');

  await it('restores stored circle selection if present in API response', async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, CIRCLE_2.id);
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_1.id ? CIRCLE_1 : CIRCLE_2),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.currentCircleId, CIRCLE_2.id, 'Circle 2 restored from storage');
    assert.strictEqual(state.currentCircleDetails?.circle.id, CIRCLE_2.id, 'Details for Circle 2 loaded');
    assert.strictEqual(storage.getItem(STORAGE_KEY_SELECTED_CIRCLE), CIRCLE_2.id);
  });

  // -------------------------------------------------------------------------
  // 4. Invalid Stored Selection
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Invalid Stored Selection Defense ---');

  await it('falls back to first active circle when stored ID is not in user memberships', async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, 'unauthorized-circle-999');
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_1.id ? CIRCLE_1 : CIRCLE_2),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(
      state.currentCircleId,
      CIRCLE_1.id,
      'Unauthorized stored ID rejected; fallback to first active circle'
    );
    assert.strictEqual(state.currentCircleDetails?.circle.id, CIRCLE_1.id);
    assert.strictEqual(
      storage.getItem(STORAGE_KEY_SELECTED_CIRCLE),
      CIRCLE_1.id,
      'Storage overwritten with valid circle'
    );
  });

  await it('selects first active circle over closed circle when no valid stored ID', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    // CIRCLE_CLOSED is first in array, but CIRCLE_2 is active
    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_CLOSED, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_CLOSED.id ? CIRCLE_CLOSED : CIRCLE_2),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(
      state.currentCircleId,
      CIRCLE_2.id,
      'Active circle selected ahead of closed circle'
    );
  });

  // -------------------------------------------------------------------------
  // 5. Switching Circles & Stale Details Suppression
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Switching Circles & Stale Details Suppression ---');

  await it('immediately clears stale details when switching circles before network resolves', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_1.id ? CIRCLE_1 : CIRCLE_2),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(store.getState().currentCircleDetails?.circle.id, CIRCLE_1.id);

    // Prepare delayed details fetch for Circle 2
    let resolveDetails: (value: any) => void = () => {};
    api.circles.getDetails = async () =>
      new Promise((resolve) => {
        resolveDetails = resolve;
      });

    // Initiate switch to Circle 2
    const switchPromise = store.selectCircle(CIRCLE_2.id);

    // CRITICAL INVARIANT: Details must be synchronously cleared to prevent cross-circle leak
    const interimState = store.getState();
    assert.strictEqual(interimState.currentCircleId, CIRCLE_2.id);
    assert.strictEqual(
      interimState.currentCircleDetails,
      null,
      'Stale details from Circle 1 immediately cleared while Circle 2 loads'
    );
    assert.strictEqual(interimState.detailsLoading, true, 'detailsLoading is true');

    // Resolve network request
    resolveDetails({
      success: true,
      data: createMockDetails(CIRCLE_2),
    });
    await switchPromise;

    const finalState = store.getState();
    assert.strictEqual(finalState.currentCircleDetails?.circle.id, CIRCLE_2.id);
    assert.strictEqual(finalState.detailsLoading, false);
    assert.strictEqual(storage.getItem(STORAGE_KEY_SELECTED_CIRCLE), CIRCLE_2.id);
  });

  await it('refuses to select circle user is not a member of and preserves current selection', async () => {
    const storage = new MemoryStorage();
    storage.setItem(STORAGE_KEY_SELECTED_CIRCLE, CIRCLE_1.id);
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1],
    });

    api.circles.getDetails = async () => ({
      success: true,
      data: createMockDetails(CIRCLE_1),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    let threw = false;
    try {
      await store.selectCircle('unauthorized-foreign-circle');
    } catch (err: any) {
      threw = true;
      assert(err.message.includes('not a member'));
    }

    assert(threw, 'selectCircle threw for unauthorized circle');
    assert.strictEqual(store.getState().currentCircleId, CIRCLE_1.id, 'Current selection preserved');
    assert.strictEqual(store.getState().currentCircleDetails?.circle.id, CIRCLE_1.id);
  });

  // -------------------------------------------------------------------------
  // 6. Failed API Requests
  // -------------------------------------------------------------------------
  console.log('\n--- 6. Failed API Requests & Error State ---');

  await it('captures circle list API failure cleanly without leaving loading stuck', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => {
      throw new Error('Network connection failed');
    };

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.loading, false, 'loading reset to false');
    assert.strictEqual(state.circles.length, 0);
    assert.strictEqual(state.currentCircleId, null);
    assert.strictEqual(state.currentCircleDetails, null);
    assert.strictEqual(state.error, 'Network connection failed');
  });

  await it('captures circle details API failure without leaving detailsLoading stuck', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1],
    });

    api.circles.getDetails = async () => {
      throw new Error('Failed to load circle details: 500 Internal Error');
    };

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.loading, false);
    assert.strictEqual(state.detailsLoading, false, 'detailsLoading reset to false');
    assert.strictEqual(state.currentCircleId, CIRCLE_1.id);
    assert.strictEqual(state.currentCircleDetails, null, 'Details remain null on error');
    assert(state.error?.includes('500 Internal Error'));
  });

  // -------------------------------------------------------------------------
  // 7. Sign-Out Cleanup
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Sign-Out Cleanup ---');

  await it('wipes all circle state and clears localStorage on sign-out', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === CIRCLE_1.id ? CIRCLE_1 : CIRCLE_2),
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(store.getState().circles.length, 2);
    assert.strictEqual(storage.getItem(STORAGE_KEY_SELECTED_CIRCLE), CIRCLE_1.id);

    // Trigger sign-out
    store.handleAuthChange(null, false);

    const state = store.getState();
    assert.strictEqual(state.circles.length, 0, 'Circles cleared');
    assert.strictEqual(state.currentCircleId, null, 'currentCircleId null');
    assert.strictEqual(state.currentCircle, null, 'currentCircle null');
    assert.strictEqual(state.currentCircleDetails, null, 'Details null');
    assert.strictEqual(state.loading, false, 'loading false');
    assert.strictEqual(state.detailsLoading, false, 'detailsLoading false');
    assert.strictEqual(state.error, null, 'error cleared');
    assert.strictEqual(
      storage.getItem(STORAGE_KEY_SELECTED_CIRCLE),
      null,
      'Storage entry removed on sign-out'
    );
  });

  // -------------------------------------------------------------------------
  // 8. Race Conditions Defense
  // -------------------------------------------------------------------------
  console.log('\n--- 8. Race Conditions Defense ---');

  await it('discards slower stale details response when rapid switching occurs', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1, CIRCLE_2],
    });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    // Simulate Request 1 (slow, 60ms) and Request 2 (fast, 10ms)
    api.circles.getDetails = async (circleId: string) => {
      if (circleId === CIRCLE_1.id) {
        await new Promise((r) => setTimeout(r, 60));
        return { success: true, data: createMockDetails(CIRCLE_1) };
      } else {
        await new Promise((r) => setTimeout(r, 10));
        return { success: true, data: createMockDetails(CIRCLE_2) };
      }
    };

    // User switches to Circle 1, then immediately switches to Circle 2
    const req1 = store.selectCircle(CIRCLE_1.id);
    const req2 = store.selectCircle(CIRCLE_2.id);

    await Promise.all([req1, req2]);

    const state = store.getState();
    assert.strictEqual(
      state.currentCircleId,
      CIRCLE_2.id,
      'Active circle is Circle 2'
    );
    assert.strictEqual(
      state.currentCircleDetails?.circle.id,
      CIRCLE_2.id,
      'Circle 2 details persisted; slow Circle 1 response correctly discarded'
    );
  });

  await it('discards in-flight details response if user signs out before request returns', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    api.circles.list = async () => ({
      success: true,
      data: [CIRCLE_1],
    });

    let resolveSlowFetch: (value: any) => void = () => {};
    api.circles.getDetails = async () =>
      new Promise((resolve) => {
        resolveSlowFetch = resolve;
      });

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 5));

    // Sign out while details fetch is in flight
    store.handleAuthChange(null, false);

    // Stale fetch finally resolves
    resolveSlowFetch({
      success: true,
      data: createMockDetails(CIRCLE_1),
    });
    await new Promise((r) => setTimeout(r, 10));

    const state = store.getState();
    assert.strictEqual(state.currentCircleDetails, null, 'Stale details discarded after sign-out');
    assert.strictEqual(state.currentCircleId, null);
  });

  // -------------------------------------------------------------------------
  // 9. Circle Mutation Methods (Create & Update)
  // -------------------------------------------------------------------------
  console.log('\n--- 9. Circle Mutation Methods ---');

  await it('createCircle creates, re-loads list, and selects the new circle', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    const NEW_CIRCLE: CircleListItem = {
      id: 'circle-new-333',
      name: 'Newly Created Circle',
      recipientName: 'Mom',
      status: 'ACTIVE',
      myRole: 'OWNER',
      memberCount: 1,
      joinedAt: '2026-01-03T00:00:00Z',
    };

    let list = [CIRCLE_1];
    api.circles.list = async () => ({ success: true, data: list });
    api.circles.getDetails = async (id: string) => ({
      success: true,
      data: createMockDetails(id === NEW_CIRCLE.id ? NEW_CIRCLE : CIRCLE_1),
    });

    api.circles.create = async (input: any) => {
      list = [...list, NEW_CIRCLE];
      return {
        success: true,
        data: {
          circle: {
            id: NEW_CIRCLE.id,
            name: input.name,
            recipientName: input.recipientName,
            status: 'ACTIVE',
            createdAt: '2026-01-03T00:00:00Z',
            updatedAt: '2026-01-03T00:00:00Z',
          },
          myRole: 'OWNER',
        },
      };
    };

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(store.getState().currentCircleId, CIRCLE_1.id);

    await store.createCircle({ name: 'Newly Created Circle', recipientName: 'Mom' });

    const state = store.getState();
    assert.strictEqual(state.circles.length, 2, 'Circles refreshed with new circle');
    assert.strictEqual(state.currentCircleId, NEW_CIRCLE.id, 'New circle auto-selected');
    assert.strictEqual(state.currentCircleDetails?.circle.id, NEW_CIRCLE.id, 'New circle details loaded');
    assert.strictEqual(storage.getItem(STORAGE_KEY_SELECTED_CIRCLE), NEW_CIRCLE.id);
  });

  await it('updateCircle updates active circle and refreshes details', async () => {
    const storage = new MemoryStorage();
    const store = new CircleStore({ storage });

    let currentItem = { ...CIRCLE_1 };
    api.circles.list = async () => ({ success: true, data: [currentItem] });
    api.circles.getDetails = async () => ({
      success: true,
      data: createMockDetails(currentItem),
    });

    api.circles.update = async (id: string, input: any) => {
      currentItem = {
        ...currentItem,
        name: input.name ?? currentItem.name,
        recipientName: input.recipientName ?? currentItem.recipientName,
      };
      return {
        success: true,
        data: {
          id,
          name: currentItem.name,
          recipientName: currentItem.recipientName,
          status: 'ACTIVE',
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-03T00:00:00Z',
        },
      };
    };

    store.handleAuthChange({ id: 'u1' }, false);
    await new Promise((r) => setTimeout(r, 10));

    await store.updateCircle({ name: 'Updated Rose Care' });

    const state = store.getState();
    assert.strictEqual(state.currentCircle?.name, 'Updated Rose Care');
    assert.strictEqual(state.currentCircleDetails?.circle.name, 'Updated Rose Care');
  });

  console.log('\n========================================================');
  console.log(`CircleContext Test Results: ${passed} passed, ${failed} failed`);
  console.log('========================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Unhandled test runner error:', err);
  process.exit(1);
});
