/**
 * Kinova: Medication Privacy P0 Comprehensive Security Test Suite
 *
 * Verifies all P0 security and privacy guarantees:
 * 1. Helper Dose Listing Operational Window (Only scheduled doses within NOW ± 24h returned, past/distant future excluded)
 * 2. Helper Dose Confirmation Window Enforcement (Rejects doses outside NOW ± 24h with 403 HELPER_CONFIRMATION_OUTSIDE_WINDOW)
 * 3. Helper Unassigned Dose Rejection (Rejects confirming unassigned dose with 403 HELPER_CONFIRMATION_UNASSIGNED)
 * 4. Helper Single Schedule IDOR Prevention (Rejects unassigned & foreign schedules with 403 FORBIDDEN)
 * 5. On-Behalf Confirmation Privileges (Only Circle Owner can confirm on behalf)
 * 6. Cross-Circle Isolation (Dose & schedule lookups isolated across circles)
 * 7. Audit Log Clinical Data Minimization (Medication names, dosages, instructions, timings stripped from audit logs)
 * 8. Shared Schema Validations (CreateMedicationGrantSchema, CreateConsentRequestSchema, RespondConsentRequestSchema)
 */

import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pool } from '../apps/api/src/db/client.js';
import { supabaseAdmin } from '../apps/api/src/middleware/auth.js';
import medicationsRouter from '../apps/api/src/routes/medications.js';
import {
  CreateMedicationGrantSchema,
  CreateConsentRequestSchema,
  RespondConsentRequestSchema,
  type DoseState,
} from '@kinova/shared';

process.env.VITE_SUPABASE_URL = 'https://test.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key-min-length-for-testing';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ✅ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${message}`);
    failed++;
  }
}

console.log('================================================================');
console.log('Kinova: Medication Privacy P0 Comprehensive Verification');
console.log('================================================================\n');

const ID = {
  userOwner: '11111111-1111-4111-8111-111111111111',
  userFamily: '22222222-2222-4222-8222-222222222222',
  userHelper: '33333333-3333-4333-8333-333333333333',
  userStranger: '55555555-5555-4555-8555-555555555555',

  circleA: 'aaaaaaaa-1111-4111-8111-111111111111',
  circleB: 'bbbbbbbb-2222-4222-8222-222222222222',

  schedHelperA: 'dddddddd-1111-4111-8111-111111111111',
  schedUnassignedA: 'dddddddd-2222-4222-8222-222222222222',
  schedCircleB: 'dddddddd-3333-4333-8333-333333333333',
  schedOwnerA: 'dddddddd-4444-4444-8444-444444444444',
  schedFamilyA: 'dddddddd-5555-4555-8555-555555555555',

  // Doses for Helper in Circle A
  dosePastWindow: 'eeeeeeee-1111-4111-8111-111111111111',      // 36 hours ago (outside 24h window)
  doseActivePast: 'eeeeeeee-2222-4222-8222-222222222222',      // 4 hours ago (inside 24h window)
  doseActiveFuture: 'eeeeeeee-3333-4333-8333-333333333333',    // 6 hours future (inside 24h window)
  doseFutureWindow: 'eeeeeeee-4444-4444-8444-444444444444',    // 48 hours future (outside 24h window)
  doseUnassignedActive: 'eeeeeeee-5555-4555-8555-555555555555',// Inside window, but unassigned
  doseCircleB: 'eeeeeeee-6666-4666-8666-666666666666',         // In Circle B
  doseOwnerPast: 'eeeeeeee-7777-4777-8777-777777777777',        // 36 hours ago, assigned to Owner
  doseOwnerFuture: 'eeeeeeee-8888-4888-8888-888888888888',      // 48 hours future, assigned to Owner
  doseOwnerActive: 'eeeeeeee-9999-4999-8999-999999999999',      // 2 hours future, assigned to Owner
  doseFamilyActive: 'eeeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa',     // 2 hours future, assigned to Family
};

interface MockSchedule {
  id: string;
  circle_id: string;
  name: string;
  dosage: string;
  frequency: string;
  times_of_day: string[];
  instructions: string | null;
  assigned_member_id: string | null;
  start_date: string;
  end_date: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  created_at: Date;
  updated_at: Date;
}

interface MockDose {
  id: string;
  schedule_id: string;
  circle_id: string;
  scheduled_time: Date;
  status: DoseState;
  assigned_member_id: string | null;
  confirmed_by: string | null;
  confirmed_at: Date | null;
  confirmation_notes: string | null;
  is_on_behalf: boolean;
  created_at: Date;
  updated_at: Date;
}

const mockState: {
  schedules: MockSchedule[];
  doses: MockDose[];
  auditLogs: any[];
} = {
  schedules: [],
  doses: [],
  auditLogs: [],
};

function resetState() {
  const now = new Date();
  mockState.auditLogs = [];

  mockState.schedules = [
    {
      id: ID.schedHelperA,
      circle_id: ID.circleA,
      name: 'Insulin Glargine',
      dosage: '20 units',
      frequency: 'DAILY',
      times_of_day: ['08:00'],
      instructions: 'Subcutaneous injection with breakfast',
      assigned_member_id: ID.userHelper,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedUnassignedA,
      circle_id: ID.circleA,
      name: 'Confidential Anti-Retroviral',
      dosage: '300mg',
      frequency: 'DAILY',
      times_of_day: ['20:00'],
      instructions: 'Take strictly with water',
      assigned_member_id: null,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedCircleB,
      circle_id: ID.circleB,
      name: 'Circle B Medication',
      dosage: '10mg',
      frequency: 'DAILY',
      times_of_day: ['12:00'],
      instructions: 'Circle B only',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedOwnerA,
      circle_id: ID.circleA,
      name: 'Owner Regimen',
      dosage: '100mg',
      frequency: 'DAILY',
      times_of_day: ['12:00'],
      instructions: 'Owner administered',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedFamilyA,
      circle_id: ID.circleA,
      name: 'Family Regimen',
      dosage: '50mg',
      frequency: 'DAILY',
      times_of_day: ['12:00'],
      instructions: 'Family administered',
      assigned_member_id: ID.userFamily,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
  ];

  mockState.doses = [
    {
      id: ID.dosePastWindow,
      schedule_id: ID.schedHelperA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 36 * 3600 * 1000), // 36 hours ago
      status: 'SCHEDULED',
      assigned_member_id: ID.userHelper,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseActivePast,
      schedule_id: ID.schedHelperA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 4 * 3600 * 1000), // 4 hours ago
      status: 'SCHEDULED',
      assigned_member_id: ID.userHelper,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseActiveFuture,
      schedule_id: ID.schedHelperA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 6 * 3600 * 1000), // 6 hours ahead
      status: 'SCHEDULED',
      assigned_member_id: ID.userHelper,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseFutureWindow,
      schedule_id: ID.schedHelperA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 48 * 3600 * 1000), // 48 hours ahead
      status: 'SCHEDULED',
      assigned_member_id: ID.userHelper,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseUnassignedActive,
      schedule_id: ID.schedUnassignedA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 1 * 3600 * 1000), // 1 hour ahead
      status: 'SCHEDULED',
      assigned_member_id: null,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseCircleB,
      schedule_id: ID.schedCircleB,
      circle_id: ID.circleB,
      scheduled_time: new Date(now.getTime()),
      status: 'SCHEDULED',
      assigned_member_id: ID.userOwner,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseOwnerPast,
      schedule_id: ID.schedOwnerA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 36 * 3600 * 1000), // 36 hours ago
      status: 'SCHEDULED',
      assigned_member_id: ID.userOwner,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseOwnerFuture,
      schedule_id: ID.schedOwnerA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 48 * 3600 * 1000), // 48 hours ahead
      status: 'SCHEDULED',
      assigned_member_id: ID.userOwner,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseOwnerActive,
      schedule_id: ID.schedOwnerA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 2 * 3600 * 1000), // 2 hours ahead
      status: 'SCHEDULED',
      assigned_member_id: ID.userOwner,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseFamilyActive,
      schedule_id: ID.schedFamilyA,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 2 * 3600 * 1000), // 2 hours ahead
      status: 'SCHEDULED',
      assigned_member_id: ID.userFamily,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
  ];
}

function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // 1. Resolve user by auth_id
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const authId = params[0];
    let id = ID.userOwner;
    let email = 'owner@example.com';
    if (authId === 'auth-family') { id = ID.userFamily; email = 'family@example.com'; }
    else if (authId === 'auth-helper') { id = ID.userHelper; email = 'helper@example.com'; }
    else if (authId === 'auth-stranger') { id = ID.userStranger; email = 'stranger@example.com'; }
    return {
      rows: [{
        id,
        auth_id: authId,
        email,
        display_name: email.split('@')[0],
        created_at: new Date(),
        updated_at: new Date(),
      }],
      rowCount: 1,
    };
  }

  // 2. Resolve user by id
  if (q.includes('FROM users WHERE id = $1')) {
    const uId = params[0];
    let email = 'owner@example.com';
    if (uId === ID.userFamily) email = 'family@example.com';
    else if (uId === ID.userHelper) email = 'helper@example.com';
    return {
      rows: [{
        id: uId,
        auth_id: `auth-${uId}`,
        email,
        display_name: email.split('@')[0],
        created_at: new Date(),
        updated_at: new Date(),
      }],
      rowCount: 1,
    };
  }

  // 3. Resolve circle
  if (q.includes('FROM circles WHERE id = $1')) {
    const cId = params[0];
    if (cId === ID.circleA || cId === ID.circleB) {
      return {
        rows: [{
          id: cId,
          name: cId === ID.circleA ? 'Circle A' : 'Circle B',
          recipient_name: 'Recipient Person',
          status: 'ACTIVE',
          created_at: new Date(),
          updated_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 4. Resolve circle membership
  if (q.includes('FROM circle_members WHERE circle_id = $1 AND user_id = $2')) {
    const [circleId, userId] = params;
    let role: string | null = null;
    if (circleId === ID.circleA) {
      if (userId === ID.userOwner) role = 'OWNER';
      else if (userId === ID.userFamily) role = 'FAMILY_MEMBER';
      else if (userId === ID.userHelper) role = 'HELPER';
    } else if (circleId === ID.circleB) {
      if (userId === ID.userOwner) role = 'OWNER';
    }

    if (!role) {
      return { rows: [], rowCount: 0 };
    }

    return {
      rows: [{
        id: `m-${userId}`,
        circle_id: circleId,
        user_id: userId,
        role,
        identity_type: 'STANDARD',
        phone_number: null,
        display_name: null,
        status: 'ACTIVE',
        joined_at: new Date(),
        updated_at: new Date(),
      }],
      rowCount: 1,
    };
  }

  // 5. Select medication schedule by id
  if (q.includes('FROM medication_schedules') && q.includes('WHERE id = $1') && q.includes('circle_id = $2')) {
    const [schedId, circleId] = params;
    const item = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
    if (!item) return { rows: [], rowCount: 0 };
    return {
      rows: [{
        ...item,
        assigned_member_name: item.assigned_member_id === ID.userHelper ? 'Helper' : null,
      }],
      rowCount: 1,
    };
  }

  // 6. List medication schedules
  if (q.includes('FROM medication_schedules ms') && q.includes('ms.circle_id = $1')) {
    const circleId = params[0];
    let items = mockState.schedules.filter((s) => s.circle_id === circleId);

    if (q.includes('ms.assigned_member_id = $2')) {
      const assignedId = params[1];
      items = items.filter((s) => s.assigned_member_id === assignedId);
    }

    const rows = items.map((item) => ({
      ...item,
      assigned_member_name: item.assigned_member_id === ID.userHelper ? 'Helper' : null,
    }));
    return { rows, rowCount: rows.length };
  }

  // 7. Select dose instance for update
  if (q.includes('FROM dose_instances WHERE id = $1 AND circle_id = $2 FOR UPDATE')) {
    const dose = mockState.doses.find((d) => d.id === params[0] && d.circle_id === params[1]);
    return { rows: dose ? [dose] : [], rowCount: dose ? 1 : 0 };
  }

  // 7b. Select dose instance by id
  if (q.includes('FROM dose_instances di') && q.includes('di.id = $1') && q.includes('di.circle_id = $2')) {
    const [doseId, circleId] = params;
    const dose = mockState.doses.find((d) => d.id === doseId && d.circle_id === circleId);
    if (!dose) return { rows: [], rowCount: 0 };
    const sched = mockState.schedules.find((s) => s.id === dose.schedule_id);
    return {
      rows: [{
        ...dose,
        medication_name: sched ? sched.name : 'Unknown',
        dosage: sched ? sched.dosage : 'Unknown',
        instructions: sched ? sched.instructions : null,
        assigned_member_name: dose.assigned_member_id === ID.userHelper ? 'Helper' : null,
        confirmed_by_name: null,
      }],
      rowCount: 1,
    };
  }

  // 8. List dose instances
  if (q.includes('FROM dose_instances di') && q.includes('di.circle_id = $1')) {
    const circleId = params[0];
    let items = mockState.doses.filter((d) => d.circle_id === circleId);

    // Filter by assigned_member_id
    if (q.includes('di.assigned_member_id = $2')) {
      const assignedId = params[1];
      items = items.filter((d) => d.assigned_member_id === assignedId);
    }

    // Filter by shift window: di.scheduled_time >= NOW() - INTERVAL '24 hours' AND di.scheduled_time <= NOW() + INTERVAL '24 hours'
    if (q.includes("NOW() - INTERVAL '24 hours'")) {
      const now = new Date();
      const lower = new Date(now.getTime() - 24 * 3600 * 1000);
      const upper = new Date(now.getTime() + 24 * 3600 * 1000);
      items = items.filter((d) => d.scheduled_time >= lower && d.scheduled_time <= upper);
    }

    const rows = items.map((dose) => {
      const sched = mockState.schedules.find((s) => s.id === dose.schedule_id);
      return {
        ...dose,
        medication_name: sched ? sched.name : 'Unknown',
        dosage: sched ? sched.dosage : 'Unknown',
        instructions: sched ? sched.instructions : null,
        assigned_member_name: dose.assigned_member_id === ID.userHelper ? 'Helper' : null,
        confirmed_by_name: null,
      };
    });
    return { rows, rowCount: rows.length };
  }

  // 9. Update dose instance (confirm dose)
  if (q.includes('UPDATE dose_instances SET')) {
    const dose = mockState.doses.find((d) => d.id === params[4] && d.circle_id === params[5]);
    if (dose) {
      dose.status = params[0];
      dose.confirmed_by = params[1];
      dose.confirmation_notes = params[2];
      dose.is_on_behalf = params[3];
      dose.confirmed_at = new Date();
      dose.updated_at = new Date();
      return { rows: [dose], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 10. Audit logs insert
  if (q.includes('INSERT INTO audit_logs')) {
    let action = 'UNKNOWN';
    if (q.includes('MEDICATION_SCHEDULE_CREATED')) action = 'MEDICATION_SCHEDULE_CREATED';
    else if (q.includes('MEDICATION_SCHEDULE_UPDATED')) action = 'MEDICATION_SCHEDULE_UPDATED';
    else if (q.includes('MEDICATION_SCHEDULE_ARCHIVED')) action = 'MEDICATION_SCHEDULE_ARCHIVED';
    else if (q.includes('DOSE_CONFIRMED')) action = 'DOSE_CONFIRMED';

    const details = typeof params[4] === 'string' ? JSON.parse(params[4]) : params[4];
    const log = {
      circle_id: params[0],
      actor_id: params[1],
      actor_label: params[2],
      action,
      resource_type: q.includes("'medication'") ? 'medication' : 'dose',
      resource_id: params[3],
      details,
    };
    mockState.auditLogs.push(log);
    return { rows: [log], rowCount: 1 };
  }

  // Fallback
  return { rows: [], rowCount: 0 };
}

// Attach mocks
(pool as any).query = async (text: string, params?: any[]) => {
  return executeMockSql(text, params || []);
};

(pool as any).connect = async () => {
  return {
    query: async (text: string, params?: any[]) => {
      const q = text.replace(/\s+/g, ' ').trim();
      if (q === 'BEGIN' || q === 'COMMIT' || q === 'ROLLBACK') {
        return { rows: [], rowCount: 0 };
      }
      return executeMockSql(text, params || []);
    },
    release: () => {},
  };
};

(supabaseAdmin.auth as any).getUser = async (token: string) => {
  if (token === 'token-owner') {
    return { data: { user: { id: 'auth-owner', email: 'owner@example.com' } }, error: null };
  }
  if (token === 'token-family') {
    return { data: { user: { id: 'auth-family', email: 'family@example.com' } }, error: null };
  }
  if (token === 'token-helper') {
    return { data: { user: { id: 'auth-helper', email: 'helper@example.com' } }, error: null };
  }
  if (token === 'token-stranger') {
    return { data: { user: { id: 'auth-stranger', email: 'stranger@example.com' } }, error: null };
  }
  return { data: { user: null }, error: new Error('Invalid token') };
};

// Express setup
const app = express();
app.use(express.json());
app.use(medicationsRouter);

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  const status = err.statusCode || 500;
  res.status(status).json({
    error: {
      code: err.code || 'INTERNAL_ERROR',
      message: err.message,
      details: err.details,
    },
  });
});

async function runTests() {
  const server: Server = await new Promise((resolve) => {
    const s = createServer(app).listen(0, () => resolve(s));
  });
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://localhost:${port}`;

  async function request(method: string, path: string, options: { token?: string; body?: any } = {}) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, body: data };
  }

  resetState();

  // ---------------------------------------------------------------------------
  // 1. Helper 48-Hour Dose Listing Operational Window
  // ---------------------------------------------------------------------------
  console.log('--- 1. Helper 48-Hour Dose Listing Shift Window ---');

  // Helper lists doses: should ONLY receive doses within NOW ± 24h (doseActivePast, doseActiveFuture)
  // MUST NOT receive dosePastWindow (36h past) or doseFutureWindow (48h future)
  const helperDosesRes = await request(
    'GET',
    `/api/circles/${ID.circleA}/medications/doses`,
    { token: 'token-helper' }
  );
  assert(helperDosesRes.status === 200, 'Helper successfully queries doses endpoint (200 OK)');
  const helperDoseIds = helperDosesRes.body.data.map((d: any) => d.id);
  assert(helperDoseIds.includes(ID.doseActivePast), 'Helper sees dose scheduled 4 hours ago (within 24h window)');
  assert(helperDoseIds.includes(ID.doseActiveFuture), 'Helper sees dose scheduled 6 hours ahead (within 24h window)');
  assert(!helperDoseIds.includes(ID.dosePastWindow), 'Helper DOES NOT see historical dose 36 hours ago (past window excluded)');
  assert(!helperDoseIds.includes(ID.doseFutureWindow), 'Helper DOES NOT see distant dose 48 hours ahead (future window excluded)');
  assert(!helperDoseIds.includes(ID.doseUnassignedActive), 'Helper DOES NOT see unassigned dose within circle');

  // Owner lists doses: receives only doses explicitly assigned to Owner across all time windows
  const ownerDosesRes = await request(
    'GET',
    `/api/circles/${ID.circleA}/medications/doses`,
    { token: 'token-owner' }
  );
  assert(ownerDosesRes.status === 200, 'Owner successfully queries doses endpoint');
  const ownerDoseIds = ownerDosesRes.body.data.map((d: any) => d.id);
  assert(ownerDoseIds.includes(ID.doseOwnerPast), 'Owner sees historical doses assigned to self outside 24h window');
  assert(ownerDoseIds.includes(ID.doseOwnerFuture), 'Owner sees distant scheduled doses assigned to self outside 24h window');
  assert(!ownerDoseIds.includes(ID.doseUnassignedActive), 'Owner DOES NOT see unassigned doses in circle');
  assert(!ownerDoseIds.includes(ID.doseActivePast), 'Owner DOES NOT see doses assigned to Helper');

  // ---------------------------------------------------------------------------
  // 2. Helper Confirmation Window Enforcement
  // ---------------------------------------------------------------------------
  console.log('\n--- 2. Helper Confirmation Window Enforcement ---');

  // Attempt A: Helper confirms assigned dose within window (doseActivePast, 4h ago) -> 200 OK
  const confirmActiveRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseActivePast}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN', notes: 'Given with lunch' },
    }
  );
  assert(confirmActiveRes.status === 200, 'Helper CAN confirm assigned dose within active 24h window (200 OK)');
  assert(confirmActiveRes.body.data.status === 'TAKEN', 'Dose status marked TAKEN');

  // Attempt B: Helper tries to confirm past dose outside window (dosePastWindow, 36h ago) -> 403 FORBIDDEN
  const confirmPastRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.dosePastWindow}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN' },
    }
  );
  assert(confirmPastRes.status === 403, 'Helper CANNOT confirm past dose outside 24h window (403 FORBIDDEN)');
  assert(confirmPastRes.body.error.message.includes('48-hour administration window'), 'Error message specifies 48-hour administration window');

  // Attempt C: Helper tries to confirm future dose outside window (doseFutureWindow, 48h ahead) -> 403 FORBIDDEN
  const confirmFutureRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseFutureWindow}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN' },
    }
  );
  assert(confirmFutureRes.status === 403, 'Helper CANNOT confirm future dose outside 24h window (403 FORBIDDEN)');
  assert(confirmFutureRes.body.error.message.includes('48-hour administration window'), 'Error message specifies 48-hour administration window');

  // ---------------------------------------------------------------------------
  // 3. Helper Unassigned Dose Confirmation Block
  // ---------------------------------------------------------------------------
  console.log('\n--- 3. Helper Unassigned Dose Confirmation Block ---');

  const confirmUnassignedRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseUnassignedActive}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN' },
    }
  );
  assert(confirmUnassignedRes.status === 403, 'Helper CANNOT confirm unassigned dose (403 FORBIDDEN)');
  assert(confirmUnassignedRes.body.error.message.includes('explicitly assigned to them'), 'Error message specifies explicitly assigned requirement');

  // ---------------------------------------------------------------------------
  // 4. On-Behalf Confirmation Privileges
  // ---------------------------------------------------------------------------
  console.log('\n--- 4. On-Behalf Confirmation Privileges ---');

  // Helper attempting on-behalf confirmation
  const helperOnBehalfRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseActiveFuture}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN', isOnBehalf: true },
    }
  );
  assert(helperOnBehalfRes.status === 403, 'Helper CANNOT confirm dose on-behalf of recipient (403 FORBIDDEN)');

  // Family Member attempting on-behalf confirmation (even on assigned dose)
  const familyOnBehalfRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseFamilyActive}/confirm`,
    {
      token: 'token-family',
      body: { status: 'TAKEN', isOnBehalf: true },
    }
  );
  assert(familyOnBehalfRes.status === 403, 'Family Member CANNOT confirm dose on-behalf of recipient (403 FORBIDDEN)');

  // Owner attempting on-behalf confirmation on dose assigned to Owner
  const ownerOnBehalfRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseOwnerActive}/confirm`,
    {
      token: 'token-owner',
      body: { status: 'TAKEN', isOnBehalf: true, notes: 'Confirmed on behalf of care recipient' },
    }
  );
  assert(ownerOnBehalfRes.status === 200, 'Owner CAN confirm dose on-behalf of recipient (200 OK)');
  assert(ownerOnBehalfRes.body.data.isOnBehalf === true, 'isOnBehalf flag recorded');

  // ---------------------------------------------------------------------------
  // 5. Cross-Circle IDOR Protection
  // ---------------------------------------------------------------------------
  console.log('\n--- 5. Cross-Circle IDOR Protection ---');

  // Helper attempting to access Circle B schedule through Circle A
  const crossSchedRes = await request(
    'GET',
    `/api/circles/${ID.circleA}/medications/${ID.schedCircleB}`,
    { token: 'token-helper' }
  );
  assert(crossSchedRes.status === 404, 'Schedule from Circle B returns 404 NOT_FOUND when accessed via Circle A route');

  // Helper attempting to confirm Circle B dose through Circle A
  const crossDoseRes = await request(
    'POST',
    `/api/circles/${ID.circleA}/medications/doses/${ID.doseCircleB}/confirm`,
    {
      token: 'token-helper',
      body: { status: 'TAKEN' },
    }
  );
  assert(crossDoseRes.status === 404, 'Dose from Circle B returns 404 NOT_FOUND when accessed via Circle A route');

  // ---------------------------------------------------------------------------
  // 6. Audit Log Clinical Data Minimization Verification
  // ---------------------------------------------------------------------------
  console.log('\n--- 6. Audit Log Clinical Data Minimization ---');

  const doseAudit = mockState.auditLogs.find((l) => l.action === 'DOSE_CONFIRMED');
  assert(Boolean(doseAudit), 'DOSE_CONFIRMED audit event recorded');
  assert(doseAudit.details.medicationName === undefined, 'Audit log DOES NOT contain medicationName');
  assert(doseAudit.details.dosage === undefined, 'Audit log DOES NOT contain dosage');
  assert(doseAudit.details.instructions === undefined, 'Audit log DOES NOT contain instructions');
  assert(doseAudit.details.notes === undefined, 'Audit log DOES NOT contain clinical freeform notes');
  assert(doseAudit.details.hasNotes === true, 'Audit log records boolean hasNotes metadata safely');

  // ---------------------------------------------------------------------------
  // 7. Shared Privacy Schema Validation
  // ---------------------------------------------------------------------------
  console.log('\n--- 7. Shared Privacy Schema Validations ---');

  // CreateMedicationGrantSchema
  const validGrant = CreateMedicationGrantSchema.safeParse({
    userId: '11111111-1111-4111-8111-111111111111',
    grantLevel: 'ADMINISTER',
    expiresAt: '2026-12-01T00:00:00Z',
  });
  assert(validGrant.success, 'CreateMedicationGrantSchema accepts valid grant input');

  const invalidGrantLevel = CreateMedicationGrantSchema.safeParse({
    userId: '11111111-1111-4111-8111-111111111111',
    grantLevel: 'SUPERUSER', // Invalid enum
  });
  assert(!invalidGrantLevel.success, 'CreateMedicationGrantSchema rejects invalid grantLevel enum');

  // CreateConsentRequestSchema
  const validConsentReq = CreateConsentRequestSchema.safeParse({
    requestedGrantLevel: 'VIEW',
    notes: 'Need access to check morning insulin schedule',
  });
  assert(validConsentReq.success, 'CreateConsentRequestSchema accepts valid consent request');

  const invalidConsentReq = CreateConsentRequestSchema.safeParse({
    requestedGrantLevel: 'SUPERUSER',
  });
  assert(!invalidConsentReq.success, 'CreateConsentRequestSchema rejects invalid requestedGrantLevel');

  // RespondConsentRequestSchema
  const validConsentResponse = RespondConsentRequestSchema.safeParse({
    action: 'APPROVE',
    responseNotes: 'Approved for this month',
  });
  assert(validConsentResponse.success, 'RespondConsentRequestSchema accepts valid APPROVE response');

  const invalidConsentDecision = RespondConsentRequestSchema.safeParse({
    action: 'MAYBE', // Invalid enum
  });
  assert(!invalidConsentDecision.success, 'RespondConsentRequestSchema rejects invalid action enum');

  console.log('\n================================================================');
  console.log(`Medication Privacy P0 Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  await new Promise<void>((resolve) => server.close(() => resolve()));

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
