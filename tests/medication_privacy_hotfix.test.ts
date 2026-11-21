/**
 * Kinova: Medication Privacy & Access Control Security Hotfix Regression Tests
 *
 * Verifies backend authorization hotfixes:
 * - VULN-01: Single schedule lookup IDOR prevention (Helpers cannot fetch unassigned or foreign schedules)
 * - VULN-03: Unassigned medication schedule leakage prevention (Helpers do not see unassigned schedules in list)
 * - Unauthorized confirmation of unassigned doses (Helpers cannot confirm unassigned doses)
 * - Audit log clinical data minimization (Removes name, dosage, schedule timings from details)
 */

import express from 'express';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pool } from '../apps/api/src/db/client.js';
import { supabaseAdmin } from '../apps/api/src/middleware/auth.js';
import medicationsRouter from '../apps/api/src/routes/medications.js';
import { type CircleRole, type DoseState } from '@kinova/shared';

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
console.log('Kinova: Medication Privacy Security Hotfix Regression Tests');
console.log('================================================================\n');

const ID = {
  userOwner: '11111111-1111-4111-8111-111111111111',
  userFamily: '22222222-2222-4222-8222-222222222222',
  userHelper1: '33333333-3333-4333-8333-333333333333',
  userHelper2: '44444444-4444-4444-8444-444444444444',
  circleActive: 'aaaaaaaa-1111-4111-8111-111111111111',
  
  // Schedules
  schedAssignedHelper1: 'dddddddd-1111-4111-8111-111111111111',
  schedAssignedFamily: 'dddddddd-2222-4222-8222-222222222222',
  schedUnassigned: 'dddddddd-3333-4333-8333-333333333333',

  // Doses
  doseAssignedHelper1: 'eeeeeeee-1111-4111-8111-111111111111',
  doseAssignedFamily: 'eeeeeeee-2222-4222-8222-222222222222',
  doseUnassigned: 'eeeeeeee-3333-4333-8333-333333333333',
};

// In-memory mock database state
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
      id: ID.schedAssignedHelper1,
      circle_id: ID.circleActive,
      name: 'Eye Drops',
      dosage: '1 drop',
      frequency: 'DAILY',
      times_of_day: ['08:00'],
      instructions: 'Instill in right eye',
      assigned_member_id: ID.userHelper1,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedAssignedFamily,
      circle_id: ID.circleActive,
      name: 'Sertraline',
      dosage: '50mg',
      frequency: 'DAILY',
      times_of_day: ['09:00'],
      instructions: 'Take with breakfast',
      assigned_member_id: ID.userFamily,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedUnassigned,
      circle_id: ID.circleActive,
      name: 'Sensitive Oncology Drug',
      dosage: '100mg',
      frequency: 'DAILY',
      times_of_day: ['20:00'],
      instructions: 'Confidential care regimen',
      assigned_member_id: null,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
  ];

  mockState.doses = [
    {
      id: ID.doseAssignedHelper1,
      schedule_id: ID.schedAssignedHelper1,
      circle_id: ID.circleActive,
      scheduled_time: now,
      status: 'SCHEDULED',
      assigned_member_id: ID.userHelper1,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseAssignedFamily,
      schedule_id: ID.schedAssignedFamily,
      circle_id: ID.circleActive,
      scheduled_time: now,
      status: 'SCHEDULED',
      assigned_member_id: ID.userFamily,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.doseUnassigned,
      schedule_id: ID.schedUnassigned,
      circle_id: ID.circleActive,
      scheduled_time: now,
      status: 'SCHEDULED',
      assigned_member_id: null,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
  ];
}

// Hook pool and supabaseAdmin
function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // 1. resolve user by auth_id
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const authId = params[0];
    let id = ID.userOwner;
    let email = 'owner@example.com';
    if (authId === 'auth-family') { id = ID.userFamily; email = 'family@example.com'; }
    else if (authId === 'auth-helper1') { id = ID.userHelper1; email = 'helper1@example.com'; }
    else if (authId === 'auth-helper2') { id = ID.userHelper2; email = 'helper2@example.com'; }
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

  // 2. resolve user by id
  if (q.includes('FROM users WHERE id = $1')) {
    const uId = params[0];
    let email = 'owner@example.com';
    if (uId === ID.userFamily) email = 'family@example.com';
    else if (uId === ID.userHelper1) email = 'helper1@example.com';
    else if (uId === ID.userHelper2) email = 'helper2@example.com';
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

  // 3. resolve circle
  if (q.includes('FROM circles WHERE id = $1')) {
    if (params[0] === ID.circleActive) {
      return {
        rows: [{
          id: ID.circleActive,
          name: 'Active Circle',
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

  // 4. resolve circle membership
  if (q.includes('FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = \'ACTIVE\'')) {
    const userId = params[1];
    let role: CircleRole = 'FAMILY_MEMBER';
    if (userId === ID.userOwner) role = 'OWNER';
    else if (userId === ID.userHelper1 || userId === ID.userHelper2) role = 'HELPER';

    return {
      rows: [{
        id: `mem-${userId}`,
        circle_id: ID.circleActive,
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

  // 5. listMedicationSchedules
  if (q.includes('FROM medication_schedules ms') && q.includes('ms.circle_id = $1')) {
    const circleId = params[0];
    let matching = mockState.schedules.filter((s) => s.circle_id === circleId);
    if (q.includes('ms.assigned_member_id = $2')) {
      const helperId = params[1];
      matching = matching.filter((s) => s.assigned_member_id === helperId);
    }
    const rows = matching.map((s) => ({
      id: s.id,
      circle_id: s.circle_id,
      name: s.name,
      dosage: s.dosage,
      frequency: s.frequency,
      times_of_day: s.times_of_day,
      instructions: s.instructions,
      assigned_member_id: s.assigned_member_id,
      assigned_member_name: null,
      start_date: s.start_date,
      end_date: s.end_date,
      status: s.status,
      created_at: s.created_at,
      updated_at: s.updated_at,
    }));
    return { rows, rowCount: rows.length };
  }

  // 6. getMedicationSchedule
  if (q.includes('FROM medication_schedules ms') && q.includes('ms.id = $1 AND ms.circle_id = $2')) {
    const sched = mockState.schedules.find((s) => s.id === params[0] && s.circle_id === params[1]);
    if (sched) {
      return {
        rows: [{
          id: sched.id,
          circle_id: sched.circle_id,
          name: sched.name,
          dosage: sched.dosage,
          frequency: sched.frequency,
          times_of_day: sched.times_of_day,
          instructions: sched.instructions,
          assigned_member_id: sched.assigned_member_id,
          assigned_member_name: null,
          start_date: sched.start_date,
          end_date: sched.end_date,
          status: sched.status,
          created_at: sched.created_at,
          updated_at: sched.updated_at,
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 7. INSERT INTO medication_schedules
  if (q.includes('INSERT INTO medication_schedules')) {
    const newSched: MockSchedule = {
      id: 'dddddddd-9999-4999-8999-999999999999',
      circle_id: params[0],
      name: params[1],
      dosage: params[2],
      frequency: params[3],
      times_of_day: params[4],
      instructions: params[5],
      assigned_member_id: params[6] || null,
      start_date: params[7],
      end_date: params[8] || null,
      status: 'ACTIVE',
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockState.schedules.push(newSched);
    return { rows: [newSched], rowCount: 1 };
  }

  // 8. INSERT INTO dose_instances
  if (q.includes('INSERT INTO dose_instances')) {
    return { rows: [], rowCount: 1 };
  }

  // 9. dose_instances SELECT for update
  if (q.includes('FROM dose_instances WHERE id = $1 AND circle_id = $2 FOR UPDATE')) {
    const dose = mockState.doses.find((d) => d.id === params[0] && d.circle_id === params[1]);
    return { rows: dose ? [dose] : [], rowCount: dose ? 1 : 0 };
  }

  // 10. dose_instances UPDATE
  if (q.includes('UPDATE dose_instances SET')) {
    const dose = mockState.doses.find((d) => d.id === params[4] && d.circle_id === params[5]);
    if (dose) {
      dose.status = params[0];
      dose.confirmed_by = params[1];
      dose.confirmation_notes = params[2];
      dose.is_on_behalf = params[3];
      return { rows: [dose], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 11. audit_logs INSERT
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

  return { rows: [], rowCount: 0 };
}

(pool as any).query = async (text: any, params?: any) => {
  const queryText = typeof text === 'string' ? text : text?.text;
  return executeMockSql(queryText, params);
};

(pool as any).connect = async () => {
  return {
    query: async (text: any, params?: any) => {
      const queryText = typeof text === 'string' ? text : text?.text;
      if (queryText.includes('BEGIN') || queryText.includes('COMMIT') || queryText.includes('ROLLBACK')) {
        return { rows: [], rowCount: 0 };
      }
      return executeMockSql(queryText, params);
    },
    release: () => {},
  };
};

(supabaseAdmin.auth as any).getUser = async (token: string) => {
  if (token === 'token-owner') {
    return {
      data: { user: { id: 'auth-owner', email: 'owner@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-family') {
    return {
      data: { user: { id: 'auth-family', email: 'family@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-helper1') {
    return {
      data: { user: { id: 'auth-helper1', email: 'helper1@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-helper2') {
    return {
      data: { user: { id: 'auth-helper2', email: 'helper2@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  return { data: { user: null }, error: new Error('Invalid token') };
};

// Setup Express test app
let server: Server;
let baseUrl: string;

function setupApp(): express.Application {
  const app = express();
  app.use(express.json());
  app.use(medicationsRouter);
  return app;
}

async function request(
  method: string,
  path: string,
  options: { token?: string; body?: any } = {}
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type');
  let body: any = null;
  if (contentType?.includes('application/json')) {
    body = await res.json();
  }

  return { status: res.status, body };
}

async function runHotfixTests() {
  resetState();

  const app = setupApp();
  await new Promise<void>((resolve) => {
    server = createServer(app).listen(0, () => {
      const addr = server.address() as AddressInfo;
      baseUrl = `http://localhost:${addr.port}`;
      resolve();
    });
  });

  // -------------------------------------------------------------------------
  // Test 1: VULN-01 Single Schedule IDOR Fix
  // -------------------------------------------------------------------------
  console.log('--- 1. VULN-01 Single Schedule IDOR Fix ---');

  // Helper 1 can access schedule explicitly assigned to Helper 1
  const helperOwnSchedRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications/${ID.schedAssignedHelper1}`,
    { token: 'token-helper1' }
  );
  assert(helperOwnSchedRes.status === 200, 'Helper 1 CAN access schedule assigned to self (200 OK)');
  assert(helperOwnSchedRes.body.data.id === ID.schedAssignedHelper1, 'Returns correct assigned schedule');

  // Helper 1 CANNOT access schedule assigned to Family Member (foreign schedule)
  const helperForeignSchedRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications/${ID.schedAssignedFamily}`,
    { token: 'token-helper1' }
  );
  assert(helperForeignSchedRes.status === 403, 'Helper 1 CANNOT access schedule assigned to another member (403 FORBIDDEN)');
  assert(helperForeignSchedRes.body.error.code === 'FORBIDDEN', 'Error code is FORBIDDEN');

  // Helper 1 CANNOT access unassigned schedule (VULN-01 IDOR blocked)
  const helperUnassignedSchedRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications/${ID.schedUnassigned}`,
    { token: 'token-helper1' }
  );
  assert(helperUnassignedSchedRes.status === 403, 'Helper 1 CANNOT access unassigned sensitive schedule (403 FORBIDDEN)');

  // Owner without explicit assignment CANNOT access unassigned schedule (MVP privacy rule)
  const ownerSchedRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications/${ID.schedUnassigned}`,
    { token: 'token-owner' }
  );
  assert(ownerSchedRes.status === 403, 'Owner cannot access unassigned schedule without explicit assignment (403 FORBIDDEN)');

  // -------------------------------------------------------------------------
  // Test 2: VULN-03 Unassigned Schedule Leakage in List Fix
  // -------------------------------------------------------------------------
  console.log('\n--- 2. VULN-03 Unassigned Schedule Leakage in List Fix ---');

  // Helper 1 lists schedules: must ONLY see assigned schedule (Eye Drops), NOT the unassigned oncology drug
  const helperListRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications`,
    { token: 'token-helper1' }
  );
  assert(helperListRes.status === 200, 'Helper 1 can list schedules (200 OK)');
  assert(helperListRes.body.data.length === 1, 'Helper 1 receives exactly 1 schedule (only assigned)');
  assert(helperListRes.body.data[0].id === ID.schedAssignedHelper1, 'Helper 1 receives only their assigned schedule');
  assert(
    !helperListRes.body.data.some((s: any) => s.id === ID.schedUnassigned),
    'Unassigned sensitive schedule is STRICTLY EXCLUDED from Helper list (VULN-03 fixed)'
  );

  // Helper 2 has no assigned schedules: receives empty list (does NOT see unassigned schedule)
  const helper2ListRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications`,
    { token: 'token-helper2' }
  );
  assert(helper2ListRes.status === 200, 'Helper 2 can query list (200 OK)');
  assert(helper2ListRes.body.data.length === 0, 'Helper 2 receives empty list when nothing is assigned');

  // Owner lists schedules: receives only schedules assigned to Owner (0 assigned)
  const ownerListRes = await request(
    'GET',
    `/api/circles/${ID.circleActive}/medications`,
    { token: 'token-owner' }
  );
  assert(ownerListRes.status === 200, 'Owner can list schedules');
  assert(ownerListRes.body.data.length === 0, 'Owner receives only assigned schedules (0 assigned)');

  // -------------------------------------------------------------------------
  // Test 3: Unauthorized Confirmation of Unassigned Doses Fix
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Unauthorized Confirmation of Unassigned Doses Fix ---');

  // Helper 1 CAN confirm dose explicitly assigned to Helper 1
  const helperConfirmAssigned = await request(
    'POST',
    `/api/circles/${ID.circleActive}/medications/doses/${ID.doseAssignedHelper1}/confirm`,
    {
      token: 'token-helper1',
      body: { status: 'TAKEN', notes: 'Administered eye drops' },
    }
  );
  assert(helperConfirmAssigned.status === 200, 'Helper 1 CAN confirm dose assigned to self (200 OK)');

  // Helper 1 CANNOT confirm unassigned dose (blocked by hotfix)
  const helperConfirmUnassigned = await request(
    'POST',
    `/api/circles/${ID.circleActive}/medications/doses/${ID.doseUnassigned}/confirm`,
    {
      token: 'token-helper1',
      body: { status: 'TAKEN' },
    }
  );
  assert(helperConfirmUnassigned.status === 403, 'Helper 1 CANNOT confirm unassigned dose (403 FORBIDDEN)');
  assert(helperConfirmUnassigned.body.error.message.includes('explicitly assigned'), 'Error mentions explicit assignment requirement');

  // Helper 1 CANNOT confirm dose assigned to Family Member
  const helperConfirmForeign = await request(
    'POST',
    `/api/circles/${ID.circleActive}/medications/doses/${ID.doseAssignedFamily}/confirm`,
    {
      token: 'token-helper1',
      body: { status: 'TAKEN' },
    }
  );
  assert(helperConfirmForeign.status === 403, 'Helper 1 CANNOT confirm dose assigned to another member (403 FORBIDDEN)');

  // Family Member CANNOT confirm unassigned dose (caregiver must be explicitly assigned)
  const familyConfirmUnassigned = await request(
    'POST',
    `/api/circles/${ID.circleActive}/medications/doses/${ID.doseUnassigned}/confirm`,
    {
      token: 'token-family',
      body: { status: 'TAKEN', notes: 'Family member administered' },
    }
  );
  assert(familyConfirmUnassigned.status === 403, 'Family Member CANNOT confirm unassigned dose (403 FORBIDDEN)');

  // -------------------------------------------------------------------------
  // Test 4: Audit Log Clinical Data Minimization
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Audit Log Clinical Data Minimization ---');

  mockState.auditLogs = [];
  const createSchedRes = await request(
    'POST',
    `/api/circles/${ID.circleActive}/medications`,
    {
      token: 'token-owner',
      body: {
        name: 'Highly Sensitive Lithium Carbonate',
        dosage: '300mg',
        frequency: 'DAILY',
        timesOfDay: ['21:00'],
        instructions: 'Psychiatric mood stabilizer. Do not skip doses.',
        startDate: '2026-11-20',
      },
    }
  );
  assert(createSchedRes.status === 201, 'Owner creates medication schedule (201)');

  const auditEntry = mockState.auditLogs.find((l) => l.action === 'MEDICATION_SCHEDULE_CREATED');
  assert(Boolean(auditEntry), 'Audit log entry created for MEDICATION_SCHEDULE_CREATED');
  assert(auditEntry.details.name === undefined, 'Audit log details STRICTLY OMITS medication name');
  assert(auditEntry.details.dosage === undefined, 'Audit log details STRICTLY OMITS dosage strength');
  assert(auditEntry.details.timesOfDay === undefined, 'Audit log details STRICTLY OMITS schedule timings');
  assert(auditEntry.details.instructions === undefined, 'Audit log details STRICTLY OMITS clinical instructions');
  assert(auditEntry.details.hasInstructions === true, 'Audit log records boolean hasInstructions metadata');
  assert(auditEntry.details.hasAssignedCaregiver === false, 'Audit log records non-clinical caregiver metadata');

  console.log('\n================================================================');
  console.log(`Security Hotfix Test Results: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  await new Promise<void>((resolve) => server.close(() => resolve()));

  if (failed > 0) {
    process.exit(1);
  }
}

runHotfixTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
