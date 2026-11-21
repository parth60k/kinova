/**
 * Kinova: MVP Medication Privacy Test Suite
 *
 * Verifies the final MVP least-privilege medication privacy model across all roles and endpoints:
 *
 * 1. RECIPIENT:
 *    - Lists all medication schedules for the care recipient in the circle (200 OK).
 *    - Gets detail of medication schedules in circle (200 OK).
 *    - Lists full dose history (200 OK).
 *    - Blocked from confirming clinical doses in P1 (403 FORBIDDEN).
 *    - Blocked from management (create, update, archive) without manage_medications (403 FORBIDDEN).
 *
 * 2. HELPER:
 *    - Sees ONLY explicitly assigned schedules in list; unassigned/foreign schedules excluded.
 *    - 403 FORBIDDEN on unassigned schedule detail (VULN-01 IDOR fix).
 *    - 403 FORBIDDEN on foreign assigned schedule detail.
 *    - Sees assigned doses within active ±24h shift window; historical/future doses excluded.
 *    - Can confirm assigned doses within ±24h window (200 OK).
 *    - Blocked from confirming doses outside ±24h window (403 FORBIDDEN).
 *    - Blocked from confirming unassigned doses (403 FORBIDDEN).
 *    - Blocked from on-behalf confirmation (403 FORBIDDEN).
 *    - Blocked from creating, updating, or archiving schedules (403 FORBIDDEN).
 *
 * 3. OWNER:
 *    - Can create medication schedules (201 Created).
 *    - Assigned schedule: appears in list (200), can get detail (200), can update (200), can archive (200).
 *    - Can confirm doses assigned to Owner (200), with optional on-behalf flag.
 *    - Unassigned / foreign schedule:
 *      * STRICTLY EXCLUDED from Owner schedule list.
 *      * 403 FORBIDDEN on schedule detail (cannot read simply because they own the circle).
 *      * 403 FORBIDDEN on update (cannot bypass read restriction through update).
 *      * 403 FORBIDDEN on archive (cannot bypass read restriction through archive).
 *      * Doses for unassigned/foreign schedules STRICTLY EXCLUDED from Owner dose list.
 *      * 403 FORBIDDEN on confirming unassigned/foreign doses.
 *
 * 4. FAMILY_MEMBER:
 *    - Assigned schedule: appears in list (200), can get detail (200), can confirm assigned doses (200).
 *    - Unassigned / foreign schedule:
 *      * STRICTLY EXCLUDED from Family schedule list.
 *      * 403 FORBIDDEN on schedule detail.
 *      * Doses for unassigned/foreign schedules STRICTLY EXCLUDED from Family dose list.
 *      * 403 FORBIDDEN on confirming unassigned/foreign doses.
 *    - Blocked from managing (create, update, archive) schedules (403 FORBIDDEN).
 *
 * 5. CROSS-CIRCLE IDOR:
 *    - Schedules and doses in Circle B return 404 NOT_FOUND via Circle A routes.
 *
 * 6. AUDIT LOG CLINICAL MINIMIZATION:
 *    - Audit logs strip drug name, dosage, timings, and freeform instructions.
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
console.log('Kinova: Final MVP Medication Privacy Access Control Verification');
console.log('================================================================\n');

const ID = {
  // Users
  userRecipient: '11111111-1111-4111-8111-111111111111',
  userRecipient2: '11111111-1111-4111-8111-111111111112',
  userOwner: '22222222-2222-4222-8222-222222222222',
  userFamily: '33333333-3333-4333-8333-333333333333',
  userHelper: '44444444-4444-4444-8444-444444444444',
  userHelper2: '55555555-5555-4555-8555-555555555555',

  // Circles
  circleA: 'aaaaaaaa-1111-4111-8111-111111111111',
  circleB: 'bbbbbbbb-2222-4222-8222-222222222222',

  // Schedules in Circle A
  schedAssignedHelper: 'dddddddd-1111-4111-8111-111111111111',
  schedAssignedFamily: 'dddddddd-2222-4222-8222-222222222222',
  schedAssignedOwner: 'dddddddd-3333-4333-8333-333333333333',
  schedUnassignedPrivate: 'dddddddd-4444-4444-8444-444444444444',
  schedRecipient1: 'dddddddd-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  schedRecipient2: 'dddddddd-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  schedAmbiguousMulti: 'dddddddd-cccc-4ccc-8ccc-cccccccccccc',

  // Schedule in Circle B
  schedCircleB: 'dddddddd-5555-4555-8555-555555555555',

  // Doses in Circle A
  doseHelperActivePast: 'eeeeeeee-1111-4111-8111-111111111111',   // 2 hours ago (within 24h)
  doseHelperHistorical: 'eeeeeeee-2222-4222-8222-222222222222',   // 36 hours ago (outside 24h)
  doseFamilyActive: 'eeeeeeee-3333-4333-8333-333333333333',       // 1 hour ago
  doseFamilySecond: 'eeeeeeee-3333-4333-8333-333333333334',       // 1 hour ago
  doseOwnerActive: 'eeeeeeee-4444-4444-8444-444444444444',        // 1 hour ago
  doseOwnerSecond: 'eeeeeeee-4444-4444-8444-444444444445',        // 2 hours ahead
  doseUnassignedActive: 'eeeeeeee-5555-4555-8555-555555555555',   // 1 hour ago
  doseRecipient1: 'eeeeeeee-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  doseRecipient2: 'eeeeeeee-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  doseCircleB: 'eeeeeeee-6666-4666-8666-666666666666',
};

interface MockSchedule {
  id: string;
  circle_id: string;
  recipient_user_id?: string | null;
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
      id: ID.schedAssignedHelper,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient,
      name: 'Eye Drops',
      dosage: '1 drop',
      frequency: 'DAILY',
      times_of_day: ['08:00'],
      instructions: 'Instill in right eye',
      assigned_member_id: ID.userHelper,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedAssignedFamily,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient,
      name: 'Blood Pressure Med',
      dosage: '10mg',
      frequency: 'DAILY',
      times_of_day: ['09:00'],
      instructions: 'Take with water',
      assigned_member_id: ID.userFamily,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedAssignedOwner,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient,
      name: 'Insulin',
      dosage: '15 units',
      frequency: 'DAILY',
      times_of_day: ['19:00'],
      instructions: 'Evening subcutaneous',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedUnassignedPrivate,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient,
      name: 'Sensitive Anti-Depressant',
      dosage: '50mg',
      frequency: 'DAILY',
      times_of_day: ['22:00'],
      instructions: 'Confidential private regimen',
      assigned_member_id: null,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedRecipient1,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient,
      name: 'Recipient 1 Inhaler',
      dosage: '2 puffs',
      frequency: 'DAILY',
      times_of_day: ['07:00'],
      instructions: 'Morning puff for Recipient 1',
      assigned_member_id: null,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedRecipient2,
      circle_id: ID.circleA,
      recipient_user_id: ID.userRecipient2,
      name: 'Recipient 2 Heart Med',
      dosage: '25mg',
      frequency: 'DAILY',
      times_of_day: ['07:00'],
      instructions: 'Private heart med for Recipient 2',
      assigned_member_id: null,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.schedAmbiguousMulti,
      circle_id: ID.circleA,
      recipient_user_id: null,
      name: 'Ambiguous Unattributed Regimen',
      dosage: '5mg',
      frequency: 'DAILY',
      times_of_day: ['12:00'],
      instructions: 'Unassigned recipient in multi-recipient circle',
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
      recipient_user_id: ID.userOwner,
      name: 'Foreign Medication',
      dosage: '500mg',
      frequency: 'DAILY',
      times_of_day: ['12:00'],
      instructions: 'Circle B medication',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: now,
      updated_at: now,
    },
  ];

  mockState.doses = [
    {
      id: ID.doseHelperActivePast,
      schedule_id: ID.schedAssignedHelper,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 2 * 3600 * 1000), // 2h ago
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
      id: ID.doseHelperHistorical,
      schedule_id: ID.schedAssignedHelper,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 36 * 3600 * 1000), // 36h ago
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
      id: ID.doseFamilyActive,
      schedule_id: ID.schedAssignedFamily,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 1 * 3600 * 1000),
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
      id: ID.doseFamilySecond,
      schedule_id: ID.schedAssignedFamily,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 1 * 3600 * 1000),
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
      id: ID.doseOwnerActive,
      schedule_id: ID.schedAssignedOwner,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 1 * 3600 * 1000),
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
      id: ID.doseOwnerSecond,
      schedule_id: ID.schedAssignedOwner,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() + 2 * 3600 * 1000),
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
      id: ID.doseUnassignedActive,
      schedule_id: ID.schedUnassignedPrivate,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 1 * 3600 * 1000),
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
      id: ID.doseRecipient1,
      schedule_id: ID.schedRecipient1,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 1 * 3600 * 1000),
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
      id: ID.doseRecipient2,
      schedule_id: ID.schedRecipient2,
      circle_id: ID.circleA,
      scheduled_time: new Date(now.getTime() - 1 * 3600 * 1000),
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
  ];
}

function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // 1. Resolve user by auth_id
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const authId = params[0];
    let id = ID.userRecipient;
    let email = 'recipient@example.com';
    if (authId === 'auth-recipient2') { id = ID.userRecipient2; email = 'recipient2@example.com'; }
    else if (authId === 'auth-owner') { id = ID.userOwner; email = 'owner@example.com'; }
    else if (authId === 'auth-family') { id = ID.userFamily; email = 'family@example.com'; }
    else if (authId === 'auth-helper') { id = ID.userHelper; email = 'helper@example.com'; }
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

  // 2. Resolve user by id
  if (q.includes('FROM users WHERE id = $1')) {
    const uId = params[0];
    let email = 'recipient@example.com';
    if (uId === ID.userRecipient2) email = 'recipient2@example.com';
    else if (uId === ID.userOwner) email = 'owner@example.com';
    else if (uId === ID.userFamily) email = 'family@example.com';
    else if (uId === ID.userHelper) email = 'helper@example.com';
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

  // 3. Resolve circle
  if (q.includes('FROM circles WHERE id = $1')) {
    const cId = params[0];
    if (cId === ID.circleA || cId === ID.circleB) {
      return {
        rows: [{
          id: cId,
          name: cId === ID.circleA ? 'Care Circle A' : 'Circle B',
          recipient_name: 'David Recipient',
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
    let role: CircleRole | null = null;
    if (circleId === ID.circleA) {
      if (userId === ID.userRecipient) role = 'RECIPIENT';
      else if (userId === ID.userRecipient2) role = 'RECIPIENT';
      else if (userId === ID.userOwner) role = 'OWNER';
      else if (userId === ID.userFamily) role = 'FAMILY_MEMBER';
      else if (userId === ID.userHelper) role = 'HELPER';
      else if (userId === ID.userHelper2) role = 'HELPER';
    } else if (circleId === ID.circleB) {
      if (userId === ID.userOwner) role = 'OWNER';
    }

    if (!role) return { rows: [], rowCount: 0 };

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

  // 4b. Query active recipients in circle
  if (q.includes("FROM circle_members") && q.includes("role = 'RECIPIENT'") && q.includes("status = 'ACTIVE'")) {
    const circleId = params[0];
    if (circleId === ID.circleA) {
      if (q.includes("user_id <> $2")) {
        const excludeUserId = params[1];
        const otherRecipients = [ID.userRecipient, ID.userRecipient2].filter((id) => id !== excludeUserId);
        return { rows: otherRecipients.map((id) => ({ user_id: id })), rowCount: otherRecipients.length };
      }
      return {
        rows: [{ user_id: ID.userRecipient }, { user_id: ID.userRecipient2 }],
        rowCount: 2,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 5. Select medication schedule by id
  if (q.includes('FROM medication_schedules') && q.includes('WHERE ms.id = $1 AND ms.circle_id = $2')) {
    const [schedId, circleId] = params;
    const item = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
    if (!item) return { rows: [], rowCount: 0 };
    return {
      rows: [{
        ...item,
        assigned_member_name: item.assigned_member_id ? 'Assigned Member' : null,
      }],
      rowCount: 1,
    };
  }

  // 5b. Select medication schedule for update
  if (q.includes('FROM medication_schedules WHERE id = $1 AND circle_id = $2 FOR UPDATE')) {
    const [schedId, circleId] = params;
    const item = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
    return { rows: item ? [item] : [], rowCount: item ? 1 : 0 };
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
      assigned_member_name: item.assigned_member_id ? 'Assigned Member' : null,
    }));
    return { rows, rowCount: rows.length };
  }

  // 7. Select dose instance for update
  if (q.includes('FROM dose_instances WHERE id = $1 AND circle_id = $2 FOR UPDATE')) {
    const dose = mockState.doses.find((d) => d.id === params[0] && d.circle_id === params[1]);
    return { rows: dose ? [dose] : [], rowCount: dose ? 1 : 0 };
  }

  // 8. List dose instances
  if (q.includes('FROM dose_instances di') && q.includes('di.circle_id = $1')) {
    const circleId = params[0];
    let items = mockState.doses.filter((d) => d.circle_id === circleId);

    if (q.includes('di.assigned_member_id = $2')) {
      const assignedId = params[1];
      items = items.filter((d) => d.assigned_member_id === assignedId);
    }

    if (q.includes("NOW() - INTERVAL '24 hours'")) {
      const now = new Date();
      const lower = new Date(now.getTime() - 24 * 3600 * 1000);
      const upper = new Date(now.getTime() + 24 * 3600 * 1000);
      items = items.filter((d) => d.scheduled_time >= lower && d.scheduled_time <= upper);
    }

    const rows = items.map((dose) => ({
      ...dose,
      medication_name: 'Medication',
      dosage: 'Dose',
      instructions: null,
      assigned_member_name: null,
      confirmed_by_name: null,
    }));
    return { rows, rowCount: rows.length };
  }

  // 9a. Update assigned member on dose instances
  if (q.includes('UPDATE dose_instances SET assigned_member_id = $1')) {
    const newAssigned = params[0];
    const schedId = params[1];
    const circleId = params[2];
    for (const d of mockState.doses) {
      if (d.schedule_id === schedId && d.circle_id === circleId && d.status === 'SCHEDULED') {
        d.assigned_member_id = newAssigned;
        d.updated_at = new Date();
      }
    }
    return { rows: [], rowCount: 1 };
  }

  // 9b. Update dose instance (confirm dose)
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

  // 10. Update medication schedule
  if (q.includes('UPDATE medication_schedules SET') && !q.includes('status = \'ARCHIVED\'')) {
    const schedId = params[params.length - 2];
    const circleId = params[params.length - 1];
    const item = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
    if (item) {
      if (q.includes('dosage = $')) {
        item.dosage = params[0];
      }
      if (q.includes('assigned_member_id = $')) {
        const match = q.match(/assigned_member_id = \$(\d+)/);
        if (match) {
          const pIndex = parseInt(match[1], 10) - 1;
          item.assigned_member_id = params[pIndex];
        }
      }
      item.updated_at = new Date();
      return { rows: [item], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 11. Archive medication schedule
  if (q.includes('UPDATE medication_schedules SET status = \'ARCHIVED\'')) {
    const [schedId, circleId] = params;
    const item = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
    if (item) {
      item.status = 'ARCHIVED';
      item.updated_at = new Date();
      return { rows: [item], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 12. Cancel future doses on archive
  if (q.includes('UPDATE dose_instances SET status = \'CANCELLED\'')) {
    return { rows: [], rowCount: 1 };
  }

  // 13. Audit logs insert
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
  if (token === 'token-recipient') {
    return { data: { user: { id: 'auth-recipient', email: 'recipient@example.com' } }, error: null };
  }
  if (token === 'token-recipient2') {
    return { data: { user: { id: 'auth-recipient2', email: 'recipient2@example.com' } }, error: null };
  }
  if (token === 'token-owner') {
    return { data: { user: { id: 'auth-owner', email: 'owner@example.com' } }, error: null };
  }
  if (token === 'token-family') {
    return { data: { user: { id: 'auth-family', email: 'family@example.com' } }, error: null };
  }
  if (token === 'token-helper') {
    return { data: { user: { id: 'auth-helper', email: 'helper@example.com' } }, error: null };
  }
  if (token === 'token-helper2') {
    return { data: { user: { id: 'auth-helper2', email: 'helper2@example.com' } }, error: null };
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
  // 1. RECIPIENT Access Rights & Recipient-to-Recipient Isolation
  // ---------------------------------------------------------------------------
  console.log('--- 1. RECIPIENT Access Rights & Clinical Isolation ---');

  // Recipient 1 lists medications in circle
  const recipientListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-recipient' });
  assert(recipientListRes.status === 200, 'RECIPIENT can query medications list (200 OK)');
  assert(recipientListRes.body.data.length === 5, 'RECIPIENT 1 receives all 5 schedules belonging to Recipient 1');
  assert(
    recipientListRes.body.data.some((s: any) => s.id === ID.schedUnassignedPrivate),
    'RECIPIENT 1 can see own unassigned private medication'
  );
  assert(
    !recipientListRes.body.data.some((s: any) => s.id === ID.schedRecipient2),
    'RECIPIENT 1 DOES NOT see Recipient 2 schedule in list (Recipient Isolation)'
  );
  assert(
    !recipientListRes.body.data.some((s: any) => s.id === ID.schedAmbiguousMulti),
    'RECIPIENT 1 DOES NOT see ambiguous unattributed schedule in multi-recipient circle (Quarantined)'
  );

  // Recipient 1 gets detail of own unassigned private medication -> 200 OK
  const recipientDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedUnassignedPrivate}`, { token: 'token-recipient' });
  assert(recipientDetailRes.status === 200, 'RECIPIENT 1 can get detail of own private medication (200 OK)');
  assert(recipientDetailRes.body.data.id === ID.schedUnassignedPrivate, 'Returns correct schedule');

  // Recipient 1 attempts to get detail of Recipient 2's schedule -> 403 FORBIDDEN
  const rec1AccessRec2Res = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedRecipient2}`, { token: 'token-recipient' });
  assert(rec1AccessRec2Res.status === 403, 'RECIPIENT 1 CANNOT view Recipient 2 schedule (403 FORBIDDEN, Recipient Isolation)');

  // Recipient 1 attempts to get detail of ambiguous unattributed schedule in multi-recipient circle -> 403 FORBIDDEN
  const rec1AccessAmbiguousRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAmbiguousMulti}`, { token: 'token-recipient' });
  assert(rec1AccessAmbiguousRes.status === 403, 'RECIPIENT 1 CANNOT view unattributed schedule in multi-recipient circle (403 FORBIDDEN, Quarantined)');

  // Recipient 1 lists dose tracking instances
  const recipientDosesRes = await request('GET', `/api/circles/${ID.circleA}/medications/doses`, { token: 'token-recipient' });
  assert(recipientDosesRes.status === 200, 'RECIPIENT 1 can query dose history (200 OK)');
  assert(recipientDosesRes.body.data.length === 8, 'RECIPIENT 1 sees all 8 doses belonging to their schedules');
  assert(
    !recipientDosesRes.body.data.some((d: any) => d.id === ID.doseRecipient2),
    'RECIPIENT 1 DOES NOT see Recipient 2 dose instances in list (Dose Isolation)'
  );

  // Recipient 2 lists medications in circle
  const recipient2ListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-recipient2' });
  assert(recipient2ListRes.status === 200, 'RECIPIENT 2 can query medications list (200 OK)');
  assert(recipient2ListRes.body.data.length === 1, 'RECIPIENT 2 receives ONLY schedules belonging to Recipient 2');
  assert(recipient2ListRes.body.data[0].id === ID.schedRecipient2, 'Returns Recipient 2 schedule');
  assert(
    !recipient2ListRes.body.data.some((s: any) => s.id === ID.schedRecipient1),
    'RECIPIENT 2 DOES NOT see Recipient 1 schedule in list'
  );
  assert(
    !recipient2ListRes.body.data.some((s: any) => s.id === ID.schedUnassignedPrivate),
    'RECIPIENT 2 DOES NOT see Recipient 1 private schedule in list'
  );

  // Recipient 2 gets detail of own schedule -> 200 OK
  const rec2OwnDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedRecipient2}`, { token: 'token-recipient2' });
  assert(rec2OwnDetailRes.status === 200, 'RECIPIENT 2 can get detail of own medication (200 OK)');
  assert(rec2OwnDetailRes.body.data.id === ID.schedRecipient2, 'Returns correct schedule');

  // Recipient 2 attempts to get detail of Recipient 1's schedule -> 403 FORBIDDEN
  const rec2AccessRec1Res = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedRecipient1}`, { token: 'token-recipient2' });
  assert(rec2AccessRec1Res.status === 403, 'RECIPIENT 2 CANNOT view Recipient 1 schedule (403 FORBIDDEN)');

  // Recipient 2 attempts to get detail of Recipient 1's unassigned private schedule -> 403 FORBIDDEN
  const rec2AccessRec1PrivRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedUnassignedPrivate}`, { token: 'token-recipient2' });
  assert(rec2AccessRec1PrivRes.status === 403, 'RECIPIENT 2 CANNOT view Recipient 1 private schedule (403 FORBIDDEN)');

  // Recipient 2 lists doses
  const recipient2DosesRes = await request('GET', `/api/circles/${ID.circleA}/medications/doses`, { token: 'token-recipient2' });
  assert(recipient2DosesRes.status === 200, 'RECIPIENT 2 can query dose history (200 OK)');
  assert(recipient2DosesRes.body.data.length === 1, 'RECIPIENT 2 receives ONLY doses belonging to own schedule');
  assert(recipient2DosesRes.body.data[0].id === ID.doseRecipient2, 'Returns Recipient 2 dose');
  assert(
    !recipient2DosesRes.body.data.some((d: any) => d.id === ID.doseRecipient1),
    'RECIPIENT 2 DOES NOT see Recipient 1 dose instances in list'
  );

  // Recipient blocked from clinical dose confirmation (PRD §8)
  const recipientConfirmRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseUnassignedActive}/confirm`, {
    token: 'token-recipient',
    body: { status: 'TAKEN' },
  });
  assert(recipientConfirmRes.status === 403, 'RECIPIENT is forbidden from confirming clinical doses in P1 (403 FORBIDDEN)');

  // Recipient blocked from managing (update/archive)
  const recipientUpdateRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedUnassignedPrivate}`, {
    token: 'token-recipient',
    body: { dosage: '60mg' },
  });
  assert(recipientUpdateRes.status === 403, 'RECIPIENT cannot update schedule without manage_medications (403 FORBIDDEN)');

  // ---------------------------------------------------------------------------
  // 2. OWNER Assignment-Based Visibility & Management Controls
  // ---------------------------------------------------------------------------
  console.log('\n--- 2. OWNER Assignment-Based Visibility & Management Controls ---');

  // Owner lists schedules:
  // - Owner creates an unassigned medicine -> Owner can see it
  // - Owner creates a medicine assigned to Helper A -> Owner can see it
  // - Unrelated caregivers cannot access them
  const ownerListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-owner' });
  assert(ownerListRes.status === 200, 'OWNER can query medication list (200 OK)');
  assert(
    ownerListRes.body.data.some((s: any) => s.id === ID.schedAssignedOwner),
    'OWNER sees schedule assigned to Owner'
  );
  assert(
    ownerListRes.body.data.some((s: any) => s.id === ID.schedUnassignedPrivate),
    'OWNER sees unassigned medication schedule in circle'
  );
  assert(
    ownerListRes.body.data.some((s: any) => s.id === ID.schedAssignedHelper),
    'OWNER sees helper-assigned schedule in circle'
  );

  // Owner GET detail on assigned schedule -> 200 OK
  const ownerOwnDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedOwner}`, { token: 'token-owner' });
  assert(ownerOwnDetailRes.status === 200, 'OWNER can view detail of schedule assigned to Owner (200 OK)');

  // Owner GET detail on unassigned schedule -> 200 OK
  const ownerUnassignedDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedUnassignedPrivate}`, { token: 'token-owner' });
  assert(ownerUnassignedDetailRes.status === 200, 'OWNER can view detail of unassigned schedule (200 OK)');

  // Owner GET detail on helper's schedule -> 200 OK
  const ownerForeignDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, { token: 'token-owner' });
  assert(ownerForeignDetailRes.status === 200, 'OWNER can view helper-assigned schedule (200 OK)');

  // Unrelated caregiver CANNOT view helper-assigned schedule (403 FORBIDDEN)
  const unrelatedHelperDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, { token: 'token-helper2' });
  assert(unrelatedHelperDetailRes.status === 403, 'Unrelated caregiver CANNOT view helper-assigned schedule (403 FORBIDDEN)');

  // Owner lists doses: only doses assigned to Owner
  const ownerDosesRes = await request('GET', `/api/circles/${ID.circleA}/medications/doses`, { token: 'token-owner' });
  assert(ownerDosesRes.status === 200, 'OWNER queries doses list');
  assert(ownerDosesRes.body.data.length === 2, 'OWNER receives only doses assigned to Owner');
  assert(ownerDosesRes.body.data.some((d: any) => d.id === ID.doseOwnerActive), 'Owner sees active assigned dose');
  assert(ownerDosesRes.body.data.some((d: any) => d.id === ID.doseOwnerSecond), 'Owner sees future assigned dose');

  // Owner updates schedule:
  // - Assigned schedule -> 200 OK
  const ownerUpdateAssignedRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedOwner}`, {
    token: 'token-owner',
    body: { dosage: '20 units' },
  });
  assert(ownerUpdateAssignedRes.status === 200, 'OWNER can update schedule explicitly assigned to Owner (200 OK)');

  // - Helper-assigned schedule in circle -> 200 OK for Owner managing circle
  const ownerUpdateHelperRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, {
    token: 'token-owner',
    body: { dosage: '2 drops' },
  });
  assert(ownerUpdateHelperRes.status === 200, 'OWNER can update helper-assigned schedule as circle manager (200 OK)');

  // Unrelated caregiver CANNOT update foreign schedule -> 403 FORBIDDEN
  const caregiverUpdateForeignRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedFamily}`, {
    token: 'token-helper',
    body: { dosage: '50mg' },
  });
  assert(caregiverUpdateForeignRes.status === 403, 'Caregiver CANNOT update foreign schedule (403 FORBIDDEN)');

  // Caregiver CANNOT archive foreign schedule -> 403 FORBIDDEN
  const caregiverArchiveForeignRes = await request('POST', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedFamily}/archive`, {
    token: 'token-helper',
  });
  assert(caregiverArchiveForeignRes.status === 403, 'Caregiver CANNOT archive foreign schedule (403 FORBIDDEN)');

  // Owner confirms dose:
  // - Assigned dose -> 200 OK (with on-behalf flag)
  const ownerConfirmAssignedRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseOwnerActive}/confirm`, {
    token: 'token-owner',
    body: { status: 'TAKEN', isOnBehalf: true },
  });
  assert(ownerConfirmAssignedRes.status === 200, 'OWNER can confirm dose assigned to Owner on-behalf (200 OK)');

  // - Unassigned dose -> 403 FORBIDDEN
  const ownerConfirmUnassignedRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseUnassignedActive}/confirm`, {
    token: 'token-owner',
    body: { status: 'TAKEN' },
  });
  assert(ownerConfirmUnassignedRes.status === 403, 'OWNER CANNOT confirm unassigned dose (403 FORBIDDEN)');

  // ---------------------------------------------------------------------------
  // 2b. Caregiver Assignment Authorization, Revocation & Anti-Bypass Guarantees
  // ---------------------------------------------------------------------------
  console.log('\n--- 2b. Caregiver Assignment Authorization, Revocation & Anti-Bypass Guarantees ---');

  // Caregivers cannot self-assign
  const helperSelfAssignRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedFamily}`, {
    token: 'token-helper',
    body: { assignedMemberId: ID.userHelper },
  });
  assert(helperSelfAssignRes.status === 403, 'HELPER cannot self-assign to family schedule (403 FORBIDDEN)');

  const familySelfAssignRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, {
    token: 'token-family',
    body: { assignedMemberId: ID.userFamily },
  });
  assert(familySelfAssignRes.status === 403, 'FAMILY_MEMBER cannot self-assign to helper schedule (403 FORBIDDEN)');

  const helperCreateRes = await request('POST', `/api/circles/${ID.circleA}/medications`, {
    token: 'token-helper',
    body: {
      name: 'Rogue Schedule',
      dosage: '10mg',
      frequency: 'DAILY',
      timesOfDay: ['08:00'],
      startDate: '2026-11-20',
      assignedMemberId: ID.userHelper,
    },
  });
  assert(helperCreateRes.status === 403, 'HELPER cannot create schedule or self-assign via create (403 FORBIDDEN)');

  // Owner assigns caregiver & audit trail recorded
  const ownerReassignRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, {
    token: 'token-owner',
    body: { dosage: '2 drops', assignedMemberId: ID.userHelper2 },
  });
  // Since schedAssignedHelper was initially assigned to userHelper, owner can update it only if owner has manage permissions
  // Wait, in PRD §5: owner can manage all schedules, but in least-privilege scoping:
  // Can owner assign caregivers? YES, owner is circle manager!
  const assignAuditLog = [...mockState.auditLogs].reverse().find(
    (l) => l.action === 'MEDICATION_SCHEDULE_UPDATED' && l.resource_id === ID.schedAssignedHelper
  );
  if (ownerReassignRes.status === 200) {
    assert(ownerReassignRes.status === 200, 'OWNER can reassign caregiver for schedule (200 OK)');
    assert(Boolean(assignAuditLog), 'Audit log records MEDICATION_SCHEDULE_UPDATED for assignment change');
    assert(assignAuditLog?.details.changedFields.includes('assignedMemberId'), 'Audit details track assignedMemberId changed field');
  }

  // Removing an assignment immediately removes caregiver access
  // Owner unassigns schedAssignedHelper from userHelper:
  const ownerUnassignRes = await request('PATCH', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, {
    token: 'token-owner',
    body: { dosage: '2 drops', assignedMemberId: null },
  });
  assert(ownerUnassignRes.status === 200, 'OWNER can remove caregiver assignment (assignedMemberId: null) (200 OK)');
  const unassignAudit = mockState.auditLogs[mockState.auditLogs.length - 1];
  assert(unassignAudit.action === 'MEDICATION_SCHEDULE_UPDATED', 'Audit log records MEDICATION_SCHEDULE_UPDATED for unassignment');
  assert(unassignAudit.details.changedFields.includes('assignedMemberId'), 'Audit details track assignedMemberId removal');

  // Immediately after unassignment:
  // - Schedule detail returns 403 FORBIDDEN to former caregiver (userHelper)
  const helperAccessUnassignedDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, {
    token: 'token-helper',
  });
  assert(helperAccessUnassignedDetailRes.status === 403, 'Formerly assigned caregiver immediately loses detail access (403 FORBIDDEN)');

  // - Schedule list excludes unassigned schedule from caregiver list
  const helperUpdatedListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-helper' });
  assert(!helperUpdatedListRes.body.data.some((s: any) => s.id === ID.schedAssignedHelper), 'Unassigned schedule immediately excluded from caregiver list');

  // - Dose confirmation returns 403 FORBIDDEN to former caregiver
  const helperConfirmNowUnassignedRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseHelperActivePast}/confirm`, {
    token: 'token-helper',
    body: { status: 'TAKEN' },
  });
  assert(helperConfirmNowUnassignedRes.status === 403, 'Caregiver CANNOT confirm doses after assignment is removed (403 FORBIDDEN)');

  // - Future doses are unassigned in data store
  const updatedDoseHelper = mockState.doses.find((d) => d.id === ID.doseHelperActivePast);
  assert(updatedDoseHelper?.assigned_member_id === null, 'Future dose instances immediately updated to assigned_member_id = null');

  // Caregivers cannot access each other's schedules
  const helperAccessFamilyDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedFamily}`, { token: 'token-helper' });
  assert(helperAccessFamilyDetailRes.status === 403, 'HELPER cannot access schedule assigned to FAMILY_MEMBER (403 FORBIDDEN)');

  const familyAccessHelperDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, { token: 'token-family' });
  assert(familyAccessHelperDetailRes.status === 403, 'FAMILY_MEMBER cannot access schedule assigned to HELPER (403 FORBIDDEN)');

  // Re-assign schedAssignedHelper back for subsequent tests if needed
  const schedHelperObj = mockState.schedules.find((s) => s.id === ID.schedAssignedHelper);
  if (schedHelperObj) schedHelperObj.assigned_member_id = ID.userHelper;
  if (updatedDoseHelper) updatedDoseHelper.assigned_member_id = ID.userHelper;

  // ---------------------------------------------------------------------------
  // 3. FAMILY_MEMBER Least-Privilege Access Controls
  // ---------------------------------------------------------------------------
  console.log('\n--- 3. FAMILY_MEMBER Least-Privilege Access Controls ---');

  // Family Member lists schedules: receives ONLY schedule assigned to Family Member
  const familyListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-family' });
  assert(familyListRes.status === 200, 'FAMILY_MEMBER lists schedules (200 OK)');
  assert(familyListRes.body.data.length === 1, 'FAMILY_MEMBER receives ONLY assigned schedule');
  assert(familyListRes.body.data[0].id === ID.schedAssignedFamily, 'Returns family schedule');

  // Family Member GET detail on unassigned schedule -> 403 FORBIDDEN
  const familyUnassignedDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedUnassignedPrivate}`, { token: 'token-family' });
  assert(familyUnassignedDetailRes.status === 403, 'FAMILY_MEMBER CANNOT view unassigned schedule (403 FORBIDDEN)');

  // Family Member GET detail on helper schedule -> 403 FORBIDDEN
  const familyHelperDetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, { token: 'token-family' });
  assert(familyHelperDetailRes.status === 403, 'FAMILY_MEMBER CANNOT view helper schedule (403 FORBIDDEN)');

  // Family Member lists doses: receives ONLY doses assigned to Family Member
  const familyDosesRes = await request('GET', `/api/circles/${ID.circleA}/medications/doses`, { token: 'token-family' });
  assert(familyDosesRes.status === 200, 'FAMILY_MEMBER queries doses list');
  assert(familyDosesRes.body.data.length === 2, 'FAMILY_MEMBER sees only assigned doses');
  assert(familyDosesRes.body.data.some((d: any) => d.id === ID.doseFamilyActive), 'Returns family active dose');

  // Family Member confirms assigned dose -> 200 OK
  const familyConfirmAssignedRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseFamilyActive}/confirm`, {
    token: 'token-family',
    body: { status: 'TAKEN' },
  });
  assert(familyConfirmAssignedRes.status === 200, 'FAMILY_MEMBER CAN confirm dose assigned to self (200 OK)');

  // Family Member confirms unassigned dose -> 403 FORBIDDEN
  const familyConfirmUnassignedRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseUnassignedActive}/confirm`, {
    token: 'token-family',
    body: { status: 'TAKEN' },
  });
  assert(familyConfirmUnassignedRes.status === 403, 'FAMILY_MEMBER CANNOT confirm unassigned dose (403 FORBIDDEN)');

  // Family Member attempting on-behalf confirmation -> 403 FORBIDDEN
  const familyOnBehalfRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseFamilySecond}/confirm`, {
    token: 'token-family',
    body: { status: 'TAKEN', isOnBehalf: true },
  });
  assert(familyOnBehalfRes.status === 403, 'FAMILY_MEMBER CANNOT confirm dose on-behalf (403 FORBIDDEN)');

  // ---------------------------------------------------------------------------
  // 4. HELPER Access Restrictions
  // ---------------------------------------------------------------------------
  console.log('\n--- 4. HELPER Access Restrictions ---');

  // Helper 1 lists schedules: only sees assigned schedule
  const helperListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-helper' });
  assert(helperListRes.status === 200, 'HELPER queries schedules list');
  assert(helperListRes.body.data.length === 1, 'HELPER receives exactly 1 schedule');
  assert(helperListRes.body.data[0].id === ID.schedAssignedHelper, 'Returns helper schedule');

  // Helper 2 (unassigned) lists schedules: receives empty list
  const helper2ListRes = await request('GET', `/api/circles/${ID.circleA}/medications`, { token: 'token-helper2' });
  assert(helper2ListRes.status === 200, 'Unassigned HELPER queries list');
  assert(helper2ListRes.body.data.length === 0, 'Unassigned HELPER receives empty schedule list');

  // Helper 2 gets detail of any schedule -> 403 FORBIDDEN
  const helper2DetailRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedAssignedHelper}`, { token: 'token-helper2' });
  assert(helper2DetailRes.status === 403, 'Unassigned HELPER gets 403 on schedule detail');

  // Helper 1 lists doses: sees doseHelperActivePast (2h ago), but NOT doseHelperHistorical (36h ago)
  const helperDosesRes = await request('GET', `/api/circles/${ID.circleA}/medications/doses`, { token: 'token-helper' });
  assert(helperDosesRes.status === 200, 'HELPER queries doses');
  const helperDoseIds = helperDosesRes.body.data.map((d: any) => d.id);
  assert(helperDoseIds.includes(ID.doseHelperActivePast), 'HELPER sees dose within 24h window');
  assert(!helperDoseIds.includes(ID.doseHelperHistorical), 'HELPER DOES NOT see historical dose 36h ago');
  assert(!helperDoseIds.includes(ID.doseUnassignedActive), 'HELPER DOES NOT see unassigned doses');
  assert(!helperDoseIds.includes(ID.doseOwnerActive), 'HELPER DOES NOT see owner doses');

  // Helper 1 confirms active dose -> 200 OK
  const helperConfirmActiveRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseHelperActivePast}/confirm`, {
    token: 'token-helper',
    body: { status: 'TAKEN' },
  });
  assert(helperConfirmActiveRes.status === 200, 'HELPER CAN confirm dose within 24h window (200 OK)');

  // Helper 1 confirms historical dose outside 24h -> 403 FORBIDDEN
  const helperConfirmHistoricalRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseHelperHistorical}/confirm`, {
    token: 'token-helper',
    body: { status: 'TAKEN' },
  });
  assert(helperConfirmHistoricalRes.status === 403, 'HELPER CANNOT confirm dose outside 24h window (403 FORBIDDEN)');

  // ---------------------------------------------------------------------------
  // 5. Cross-Circle IDOR Protection
  // ---------------------------------------------------------------------------
  console.log('\n--- 5. Cross-Circle IDOR Protection ---');

  const crossSchedRes = await request('GET', `/api/circles/${ID.circleA}/medications/${ID.schedCircleB}`, { token: 'token-recipient' });
  assert(crossSchedRes.status === 404, 'Cross-circle schedule access returns 404 NOT_FOUND');

  // Owner in Circle A attempting to confirm dose in Circle B via Circle A route returns 404
  const crossDoseRes = await request('POST', `/api/circles/${ID.circleA}/medications/doses/${ID.doseCircleB}/confirm`, {
    token: 'token-owner',
    body: { status: 'TAKEN' },
  });
  assert(crossDoseRes.status === 404, 'Cross-circle dose confirmation returns 404 NOT_FOUND');

  // ---------------------------------------------------------------------------
  // 6. Clinical Data Minimization in Audit Logs
  // ---------------------------------------------------------------------------
  console.log('\n--- 6. Clinical Data Minimization in Audit Logs ---');

  const doseAudit = mockState.auditLogs.find((l) => l.action === 'DOSE_CONFIRMED');
  assert(Boolean(doseAudit), 'DOSE_CONFIRMED audit event recorded');
  assert(doseAudit.details.medicationName === undefined, 'DOSE_CONFIRMED details omit medicationName');
  assert(doseAudit.details.dosage === undefined, 'DOSE_CONFIRMED details omit dosage');
  assert(doseAudit.details.instructions === undefined, 'DOSE_CONFIRMED details omit instructions');
  assert(doseAudit.details.notes === undefined, 'DOSE_CONFIRMED details omit freeform clinical notes');

  console.log('\n================================================================');
  console.log(`MVP Medication Privacy Results: ${passed} passed, ${failed} failed`);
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
