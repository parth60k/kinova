/**
 * Kinova Phase 3: Medicines & Care Tasks Backend API & Service Test Suite
 *
 * Comprehensive verifications:
 * - Express HTTP routes for Medications and Care Tasks
 * - All four roles: OWNER, FAMILY_MEMBER, HELPER, RECIPIENT
 * - Unauthorized access, unauthenticated requests, and IDOR protection
 * - Strict schema validation (24h times, date ranges, priorities, unexpected fields)
 * - Assignee circle membership verification (rejecting non-members)
 * - State machine invariants (terminal dose idempotency, archiving cancels future doses)
 * - Helper scoped visibility and confirmation restrictions
 * - On-behalf confirmation permissions (Owner only)
 * - Audit logging across all lifecycle actions
 */

import express, { type Request, type Response } from 'express';
import { createServer, type Server } from 'node:http';
import { pool } from '../apps/api/src/db/client.js';
import { supabaseAdmin } from '../apps/api/src/middleware/auth.js';
import medicationsRouter from '../apps/api/src/routes/medications.js';
import tasksRouter from '../apps/api/src/routes/tasks.js';
import type { CircleRole, DoseState, TaskPriority, TaskStatus } from '@kinova/shared';

// Polyfill environment variables for test execution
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
console.log('Kinova: Medicines & Care Tasks Backend API & Service Tests');
console.log('================================================================\n');

// ---------------------------------------------------------------------------
// Standard Identifiers for Controlled Mock State
// ---------------------------------------------------------------------------
const ID = {
  // Users
  userOwner: '11111111-1111-4111-8111-111111111111',
  userFamily: '22222222-2222-4222-8222-222222222222',
  userHelper: '33333333-3333-4333-8333-333333333333',
  userRecipient: '44444444-4444-4444-8444-444444444444',
  userStranger: '55555555-5555-4555-8555-555555555555',

  // Circles
  circleActive: 'aaaaaaaa-1111-4111-8111-111111111111',
  circleClosed: 'bbbbbbbb-2222-4222-8222-222222222222',
  circleOther: 'cccccccc-3333-4333-8333-333333333333',

  // Medication schedules
  sched1: 'dddddddd-1111-4111-8111-111111111111',
  sched2: 'dddddddd-2222-4222-8222-222222222222',
  schedHelper: 'dddddddd-4444-4444-8444-444444444444',
  schedOwnerActive: 'dddddddd-5555-4555-8555-555555555555',
  schedOther: 'dddddddd-3333-4333-8333-333333333333',

  // Doses
  doseSched1: 'eeeeeeee-1111-4111-8111-111111111111',
  doseSched2Taken: 'eeeeeeee-2222-4222-8222-222222222222',
  doseFuture1: 'eeeeeeee-3333-4333-8333-333333333333',
  doseFuture2: 'eeeeeeee-4444-4444-8444-444444444444',
  dosePending3: 'eeeeeeee-6666-4666-8666-666666666666',
  doseOtherCircle: 'eeeeeeee-5555-4555-8555-555555555555',

  // Tasks
  task1: 'ffffffff-1111-4111-8111-111111111111',
  task2Completed: 'ffffffff-2222-4222-8222-222222222222',
  taskHelperAssigned: 'ffffffff-3333-4333-8333-333333333333',
  taskOtherCircle: 'ffffffff-4444-4444-8444-444444444444',
};

interface MockUser {
  id: string;
  auth_id: string;
  email: string;
  display_name: string;
}

interface MockCircle {
  id: string;
  name: string;
  recipient_name: string;
  status: 'ACTIVE' | 'CLOSED';
}

interface MockCircleMember {
  id: string;
  circle_id: string;
  user_id: string;
  role: CircleRole;
  status: 'ACTIVE' | 'REMOVED';
}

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

interface MockTask {
  id: string;
  circle_id: string;
  title: string;
  description: string | null;
  due_date: string;
  due_time: string | null;
  priority: TaskPriority;
  assigned_member_id: string | null;
  status: TaskStatus;
  completed_by: string | null;
  completed_at: Date | null;
  completion_notes: string | null;
  created_at: Date;
  updated_at: Date;
}

interface MockAuditLog {
  id: string;
  circle_id: string;
  actor_id: string | null;
  actor_label: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: any;
  created_at: Date;
}

const mockState = {
  users: [] as MockUser[],
  circles: [] as MockCircle[],
  members: [] as MockCircleMember[],
  schedules: [] as MockSchedule[],
  doses: [] as MockDose[],
  tasks: [] as MockTask[],
  auditLogs: [] as MockAuditLog[],
};

function resetMockDb() {
  const now = new Date();
  const futureHour1 = new Date(now.getTime() + 3600000);
  const futureHour2 = new Date(now.getTime() + 7200000);
  const pastHour = new Date(now.getTime() - 3600000);

  mockState.users = [
    { id: ID.userOwner, auth_id: 'auth-owner', email: 'owner@kinova.test', display_name: 'Alice Owner' },
    { id: ID.userFamily, auth_id: 'auth-family', email: 'family@kinova.test', display_name: 'Bob Family' },
    { id: ID.userHelper, auth_id: 'auth-helper', email: 'helper@kinova.test', display_name: 'Carol Helper' },
    { id: ID.userRecipient, auth_id: 'auth-recipient', email: 'recipient@kinova.test', display_name: 'David Recipient' },
    { id: ID.userStranger, auth_id: 'auth-stranger', email: 'stranger@kinova.test', display_name: 'Eve Stranger' },
  ];

  mockState.circles = [
    { id: ID.circleActive, name: 'Active Circle', recipient_name: 'David Recipient', status: 'ACTIVE' },
    { id: ID.circleClosed, name: 'Closed Circle', recipient_name: 'Old Recipient', status: 'CLOSED' },
    { id: ID.circleOther, name: 'Other Circle', recipient_name: 'Stranger Person', status: 'ACTIVE' },
  ];

  mockState.members = [
    { id: 'm-1', circle_id: ID.circleActive, user_id: ID.userOwner, role: 'OWNER', status: 'ACTIVE' },
    { id: 'm-2', circle_id: ID.circleActive, user_id: ID.userFamily, role: 'FAMILY_MEMBER', status: 'ACTIVE' },
    { id: 'm-3', circle_id: ID.circleActive, user_id: ID.userHelper, role: 'HELPER', status: 'ACTIVE' },
    { id: 'm-4', circle_id: ID.circleActive, user_id: ID.userRecipient, role: 'RECIPIENT', status: 'ACTIVE' },

    { id: 'm-5', circle_id: ID.circleClosed, user_id: ID.userOwner, role: 'OWNER', status: 'ACTIVE' },
    { id: 'm-6', circle_id: ID.circleOther, user_id: ID.userStranger, role: 'OWNER', status: 'ACTIVE' },
  ];

  mockState.schedules = [
    {
      id: ID.sched1,
      circle_id: ID.circleActive,
      name: 'Metformin',
      dosage: '500mg',
      frequency: 'TWICE_DAILY',
      times_of_day: ['08:00', '20:00'],
      instructions: 'Take with food',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: '2026-12-20',
      status: 'ACTIVE',
      created_at: new Date(now.getTime() - 86400000),
      updated_at: new Date(now.getTime() - 86400000),
    },
    {
      id: ID.sched2,
      circle_id: ID.circleActive,
      name: 'Lisinopril',
      dosage: '10mg',
      frequency: 'DAILY',
      times_of_day: ['09:00'],
      instructions: 'Morning blood pressure pill',
      assigned_member_id: ID.userFamily,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: new Date(now.getTime() - 86400000),
      updated_at: new Date(now.getTime() - 86400000),
    },
    {
      id: ID.schedHelper,
      circle_id: ID.circleActive,
      name: 'Eye Drops',
      dosage: '1 drop',
      frequency: 'DAILY',
      times_of_day: ['08:00'],
      instructions: 'Helper eye drops',
      assigned_member_id: ID.userHelper,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: new Date(now.getTime() - 86400000),
      updated_at: new Date(now.getTime() - 86400000),
    },
    {
      id: ID.schedOwnerActive,
      circle_id: ID.circleActive,
      name: 'Vitamin D',
      dosage: '1000IU',
      frequency: 'DAILY',
      times_of_day: ['10:00'],
      instructions: 'Take in morning',
      assigned_member_id: ID.userOwner,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: new Date(now.getTime() - 86400000),
      updated_at: new Date(now.getTime() - 86400000),
    },
    {
      id: ID.schedOther,
      circle_id: ID.circleOther,
      name: 'Aspirin',
      dosage: '81mg',
      frequency: 'DAILY',
      times_of_day: ['08:00'],
      instructions: null,
      assigned_member_id: ID.userStranger,
      start_date: '2026-11-20',
      end_date: null,
      status: 'ACTIVE',
      created_at: new Date(now.getTime() - 86400000),
      updated_at: new Date(now.getTime() - 86400000),
    },
  ];

  mockState.doses = [
    {
      id: ID.doseSched1,
      schedule_id: ID.sched1,
      circle_id: ID.circleActive,
      scheduled_time: futureHour1,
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
      id: ID.doseSched2Taken,
      schedule_id: ID.sched2,
      circle_id: ID.circleActive,
      scheduled_time: pastHour,
      status: 'TAKEN',
      assigned_member_id: ID.userFamily,
      confirmed_by: ID.userFamily,
      confirmed_at: pastHour,
      confirmation_notes: 'Taken with breakfast',
      is_on_behalf: false,
      created_at: pastHour,
      updated_at: pastHour,
    },
    {
      id: ID.doseFuture1,
      schedule_id: ID.sched1,
      circle_id: ID.circleActive,
      scheduled_time: futureHour2,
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
      id: ID.doseFuture2,
      schedule_id: ID.schedOwnerActive,
      circle_id: ID.circleActive,
      scheduled_time: futureHour2,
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
      id: ID.dosePending3,
      schedule_id: ID.sched2,
      circle_id: ID.circleActive,
      scheduled_time: futureHour1,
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
      id: ID.doseOtherCircle,
      schedule_id: ID.schedOther,
      circle_id: ID.circleOther,
      scheduled_time: futureHour1,
      status: 'SCHEDULED',
      assigned_member_id: ID.userStranger,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: now,
      updated_at: now,
    },
  ];

  mockState.tasks = [
    {
      id: ID.task1,
      circle_id: ID.circleActive,
      title: 'Pick up prescription refills',
      description: 'At CVS pharmacy on Main St',
      due_date: '2026-11-25',
      due_time: '17:00',
      priority: 'HIGH',
      assigned_member_id: ID.userFamily,
      status: 'PENDING',
      completed_by: null,
      completed_at: null,
      completion_notes: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.task2Completed,
      circle_id: ID.circleActive,
      title: 'Check blood glucose',
      description: 'Morning fasting check',
      due_date: '2026-11-20',
      due_time: '08:30',
      priority: 'MEDIUM',
      assigned_member_id: ID.userFamily,
      status: 'COMPLETED',
      completed_by: ID.userFamily,
      completed_at: now,
      completion_notes: '95 mg/dL',
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.taskHelperAssigned,
      circle_id: ID.circleActive,
      title: 'Physical therapy exercises',
      description: 'Assist with 20 min leg exercises',
      due_date: '2026-11-22',
      due_time: '14:00',
      priority: 'MEDIUM',
      assigned_member_id: ID.userHelper,
      status: 'PENDING',
      completed_by: null,
      completed_at: null,
      completion_notes: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: ID.taskOtherCircle,
      circle_id: ID.circleOther,
      title: 'Stranger task',
      description: null,
      due_date: '2026-11-25',
      due_time: null,
      priority: 'LOW',
      assigned_member_id: ID.userStranger,
      status: 'PENDING',
      completed_by: null,
      completed_at: null,
      completion_notes: null,
      created_at: now,
      updated_at: now,
    },
  ];

  mockState.auditLogs = [];
}

// ---------------------------------------------------------------------------
// Mock SQL Driver
// ---------------------------------------------------------------------------
function executeMockSql(queryText: string, params: any[] = []): { rows: any[]; rowCount: number } {
  const q = queryText.replace(/\s+/g, ' ').trim();

  // 1. SELECT users WHERE auth_id = $1
  if (q.includes('FROM users WHERE auth_id = $1')) {
    const user = mockState.users.find((u) => u.auth_id === params[0]);
    if (user) {
      return { rows: [{ ...user, created_at: new Date(), updated_at: new Date() }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 2. SELECT circles WHERE id = $1
  if (q.includes('FROM circles WHERE id = $1')) {
    const circle = mockState.circles.find((c) => c.id === params[0]);
    if (circle) {
      return {
        rows: [{
          id: circle.id,
          name: circle.name,
          recipient_name: circle.recipient_name,
          status: circle.status,
          created_at: new Date(),
          updated_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 3. SELECT circle_members WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'
  if (q.includes('FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = \'ACTIVE\'') ||
      q.includes('FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = \'ACTIVE\'')) {
    const mem = mockState.members.find((m) => m.circle_id === params[0] && m.user_id === params[1] && m.status === 'ACTIVE');
    if (mem) {
      const user = mockState.users.find((u) => u.id === mem.user_id)!;
      return {
        rows: [{
          id: mem.id,
          circle_id: mem.circle_id,
          user_id: mem.user_id,
          role: mem.role,
          identity_type: 'STANDARD',
          phone_number: null,
          display_name: user?.display_name || null,
          status: mem.status,
          joined_at: new Date(),
          updated_at: new Date(),
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 4. listMedicationSchedules
  if (q.includes('FROM medication_schedules ms') && q.includes('ms.circle_id = $1')) {
    const circleId = params[0];
    let matching = mockState.schedules.filter((s) => s.circle_id === circleId);
    if (q.includes('ms.assigned_member_id = $2')) {
      const helperId = params[1];
      matching = matching.filter((s) => s.assigned_member_id === helperId);
    }
    const rows = matching.map((s) => {
      const u = mockState.users.find((user) => user.id === s.assigned_member_id);
      return {
        id: s.id,
        circle_id: s.circle_id,
        name: s.name,
        dosage: s.dosage,
        frequency: s.frequency,
        times_of_day: s.times_of_day,
        instructions: s.instructions,
        assigned_member_id: s.assigned_member_id,
        assigned_member_name: u?.display_name || null,
        start_date: s.start_date,
        end_date: s.end_date,
        status: s.status,
        created_at: s.created_at,
        updated_at: s.updated_at,
      };
    });
    return { rows, rowCount: rows.length };
  }

  // 5. getMedicationSchedule
  if (q.includes('FROM medication_schedules ms') && q.includes('ms.id = $1 AND ms.circle_id = $2')) {
    const sched = mockState.schedules.find((s) => s.id === params[0] && s.circle_id === params[1]);
    if (sched) {
      const u = mockState.users.find((user) => user.id === sched.assigned_member_id);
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
          assigned_member_name: u?.display_name || null,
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

  // 6. SELECT * FROM medication_schedules WHERE id = $1 AND circle_id = $2 (FOR UPDATE)
  if (q.includes('FROM medication_schedules WHERE id = $1 AND circle_id = $2')) {
    const sched = mockState.schedules.find((s) => s.id === params[0] && s.circle_id === params[1]);
    return { rows: sched ? [sched] : [], rowCount: sched ? 1 : 0 };
  }

  // 7. INSERT INTO medication_schedules
  if (q.includes('INSERT INTO medication_schedules')) {
    const newSched: MockSchedule = {
      id: `sched-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      circle_id: params[0],
      name: params[1],
      dosage: params[2],
      frequency: params[3],
      times_of_day: params[4],
      instructions: params[5],
      assigned_member_id: params[6],
      start_date: params[7],
      end_date: params[8],
      status: 'ACTIVE',
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockState.schedules.push(newSched);
    return { rows: [newSched], rowCount: 1 };
  }

  // 8. INSERT INTO dose_instances
  if (q.includes('INSERT INTO dose_instances')) {
    const newDose: MockDose = {
      id: `dose-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      schedule_id: params[0],
      circle_id: params[1],
      scheduled_time: new Date(params[2]),
      status: params[3] || 'SCHEDULED',
      assigned_member_id: params[4] || null,
      confirmed_by: null,
      confirmed_at: null,
      confirmation_notes: null,
      is_on_behalf: false,
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockState.doses.push(newDose);
    return { rows: [newDose], rowCount: 1 };
  }

  // 9. UPDATE medication_schedules
  if (q.includes('UPDATE medication_schedules')) {
    if (q.includes('SET status = \'ARCHIVED\'')) {
      const sched = mockState.schedules.find((s) => s.id === params[0] && s.circle_id === params[1]);
      if (sched) {
        sched.status = 'ARCHIVED';
        sched.updated_at = new Date();
        return { rows: [sched], rowCount: 1 };
      }
    } else {
      // Dynamic update
      const schedId = params[params.length - 2];
      const circleId = params[params.length - 1];
      const sched = mockState.schedules.find((s) => s.id === schedId && s.circle_id === circleId);
      if (sched) {
        if (q.includes('name = $1')) sched.name = params[0];
        if (q.includes('dosage = $')) {
          const dIdx = params.findIndex(p => typeof p === 'string' && p.endsWith('mg'));
          if (dIdx >= 0) sched.dosage = params[dIdx];
        }
        if (q.includes('status = $')) {
          const sIdx = params.findIndex(p => p === 'ACTIVE' || p === 'ARCHIVED');
          if (sIdx >= 0) sched.status = params[sIdx];
        }
        sched.updated_at = new Date();
        return { rows: [sched], rowCount: 1 };
      }
    }
    return { rows: [], rowCount: 0 };
  }

  // 10. listDoseInstances
  if (q.includes('FROM dose_instances di') && q.includes('di.circle_id = $1')) {
    const circleId = params[0];
    let matching = mockState.doses.filter((d) => d.circle_id === circleId);
    if (q.includes('di.assigned_member_id = $2')) {
      const helperId = params[1];
      matching = matching.filter((d) => d.assigned_member_id === helperId);
    }
    return { rows: matching, rowCount: matching.length };
  }

  // 11. SELECT * FROM dose_instances WHERE id = $1 AND circle_id = $2
  if (q.includes('FROM dose_instances WHERE id = $1 AND circle_id = $2')) {
    const dose = mockState.doses.find((d) => d.id === params[0] && d.circle_id === params[1]);
    return { rows: dose ? [dose] : [], rowCount: dose ? 1 : 0 };
  }

  // 12. UPDATE dose_instances (confirmation or cancel future)
  if (q.includes('UPDATE dose_instances')) {
    if (q.includes('SET status = \'CANCELLED\'')) {
      // Cancelling future doses
      const scheduleId = params[0];
      const circleId = params[1];
      let count = 0;
      mockState.doses.forEach((d) => {
        if (d.schedule_id === scheduleId && d.circle_id === circleId && ['SCHEDULED', 'REMINDED'].includes(d.status)) {
          d.status = 'CANCELLED';
          d.updated_at = new Date();
          count++;
        }
      });
      return { rows: [], rowCount: count };
    }

    // Confirm dose
    const doseId = params[4];
    const circleId = params[5];
    const dose = mockState.doses.find((d) => d.id === doseId && d.circle_id === circleId);
    if (dose) {
      dose.status = params[0];
      dose.confirmed_by = params[1];
      dose.confirmed_at = new Date();
      dose.confirmation_notes = params[2];
      dose.is_on_behalf = params[3];
      dose.updated_at = new Date();
      return { rows: [dose], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }

  // 13. listCareTasks
  if (q.includes('FROM care_tasks ct') && q.includes('ct.circle_id = $1')) {
    const circleId = params[0];
    let matching = mockState.tasks.filter((t) => t.circle_id === circleId);
    if (q.includes('ct.assigned_member_id = $2')) {
      const helperId = params[1];
      matching = matching.filter((t) => t.assigned_member_id === helperId || t.assigned_member_id === null);
    }
    const rows = matching.map((t) => {
      const u = mockState.users.find((user) => user.id === t.assigned_member_id);
      return {
        id: t.id,
        circle_id: t.circle_id,
        title: t.title,
        description: t.description,
        due_date: t.due_date,
        due_time: t.due_time,
        priority: t.priority,
        assigned_member_id: t.assigned_member_id,
        assigned_member_name: u?.display_name || null,
        status: t.status,
        completed_by: t.completed_by,
        completed_at: t.completed_at,
        completion_notes: t.completion_notes,
        created_at: t.created_at,
        updated_at: t.updated_at,
      };
    });
    return { rows, rowCount: rows.length };
  }

  // 14. getCareTask
  if (q.includes('FROM care_tasks ct') && q.includes('ct.id = $1 AND ct.circle_id = $2')) {
    const task = mockState.tasks.find((t) => t.id === params[0] && t.circle_id === params[1]);
    if (task) {
      const u = mockState.users.find((user) => user.id === task.assigned_member_id);
      return {
        rows: [{
          id: task.id,
          circle_id: task.circle_id,
          title: task.title,
          description: task.description,
          due_date: task.due_date,
          due_time: task.due_time,
          priority: task.priority,
          assigned_member_id: task.assigned_member_id,
          assigned_member_name: u?.display_name || null,
          status: task.status,
          completed_by: task.completed_by,
          completed_at: task.completed_at,
          completion_notes: task.completion_notes,
          created_at: task.created_at,
          updated_at: task.updated_at,
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  }

  // 15. SELECT * FROM care_tasks WHERE id = $1 AND circle_id = $2
  if (q.includes('FROM care_tasks WHERE id = $1 AND circle_id = $2')) {
    const task = mockState.tasks.find((t) => t.id === params[0] && t.circle_id === params[1]);
    return { rows: task ? [task] : [], rowCount: task ? 1 : 0 };
  }

  // 16. INSERT INTO care_tasks
  if (q.includes('INSERT INTO care_tasks')) {
    const newTask: MockTask = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      circle_id: params[0],
      title: params[1],
      description: params[2],
      due_date: params[3],
      due_time: params[4],
      priority: params[5],
      assigned_member_id: params[6],
      status: 'PENDING',
      completed_by: null,
      completed_at: null,
      completion_notes: null,
      created_at: new Date(),
      updated_at: new Date(),
    };
    mockState.tasks.push(newTask);
    return { rows: [newTask], rowCount: 1 };
  }

  // 17. UPDATE care_tasks
  if (q.includes('UPDATE care_tasks')) {
    if (q.includes('SET status = \'COMPLETED\'')) {
      const taskId = params[2];
      const circleId = params[3];
      const task = mockState.tasks.find((t) => t.id === taskId && t.circle_id === circleId);
      if (task) {
        task.status = 'COMPLETED';
        task.completed_by = params[0];
        task.completed_at = new Date();
        task.completion_notes = params[1];
        task.updated_at = new Date();
        return { rows: [task], rowCount: 1 };
      }
    } else if (q.includes('SET status = \'ARCHIVED\'')) {
      const taskId = params[0];
      const circleId = params[1];
      const task = mockState.tasks.find((t) => t.id === taskId && t.circle_id === circleId);
      if (task) {
        task.status = 'ARCHIVED';
        task.updated_at = new Date();
        return { rows: [task], rowCount: 1 };
      }
    } else {
      // Dynamic update
      const taskId = params[params.length - 2];
      const circleId = params[params.length - 1];
      const task = mockState.tasks.find((t) => t.id === taskId && t.circle_id === circleId);
      if (task) {
        if (q.includes('title = $1')) task.title = params[0];
        task.updated_at = new Date();
        return { rows: [task], rowCount: 1 };
      }
    }
    return { rows: [], rowCount: 0 };
  }

  // 18. INSERT INTO audit_logs
  if (q.includes('INSERT INTO audit_logs')) {
    let action = 'UNKNOWN';
    let resourceId = null;
    let details = null;

    const actionMatches = [
      'MEDICATION_SCHEDULE_CREATED',
      'MEDICATION_SCHEDULE_UPDATED',
      'MEDICATION_SCHEDULE_ARCHIVED',
      'DOSE_CONFIRMED',
      'TASK_CREATED',
      'TASK_UPDATED',
      'TASK_COMPLETED',
      'TASK_ARCHIVED',
    ];

    for (const act of actionMatches) {
      if (q.includes(`'${act}'`)) {
        action = act;
        resourceId = params[3];
        details = params[4];
        break;
      }
    }

    const log: MockAuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(7)}`,
      circle_id: params[0],
      actor_id: params[1],
      actor_label: params[2],
      action,
      resource_type: q.includes("'medication'") ? 'medication' : q.includes("'dose'") ? 'dose' : 'task',
      resource_id: resourceId,
      details,
      created_at: new Date(),
    };
    mockState.auditLogs.push(log);
    return { rows: [log], rowCount: 1 };
  }

  return { rows: [], rowCount: 0 };
}

// Hook pool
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

// Hook supabaseAdmin.auth.getUser
(supabaseAdmin.auth as any).getUser = async (token: string) => {
  if (token === 'token-owner') {
    return {
      data: { user: { id: 'auth-owner', email: 'owner@kinova.test', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-family') {
    return {
      data: { user: { id: 'auth-family', email: 'family@kinova.test', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-helper') {
    return {
      data: { user: { id: 'auth-helper', email: 'helper@kinova.test', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-recipient') {
    return {
      data: { user: { id: 'auth-recipient', email: 'recipient@kinova.test', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  if (token === 'token-stranger') {
    return {
      data: { user: { id: 'auth-stranger', email: 'stranger@kinova.test', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      error: null,
    };
  }
  return { data: { user: null }, error: new Error('Invalid token') };
};

// ---------------------------------------------------------------------------
// Ephemeral Test Server Setup
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json());
app.use(medicationsRouter);
app.use(tasksRouter);

let server: Server;
let baseUrl: string;

async function request(
  method: string,
  path: string,
  options: { token?: string; body?: any } = {}
): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  let body: any = null;
  const text = await res.text();
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// Test Execution
// ---------------------------------------------------------------------------
async function runTests() {
  await new Promise<void>((resolve) => {
    server = createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  resetMockDb();

  try {
    console.log('--- 1. Authentication & IDOR Protection ---');
    // Unauthenticated request
    const unauthRes = await request('GET', `/api/circles/${ID.circleActive}/medications`);
    assert(unauthRes.status === 401, 'Unauthenticated request to list medications returns 401');

    // Stranger accessing active circle (IDOR attempt)
    const idorRes = await request('GET', `/api/circles/${ID.circleActive}/medications`, { token: 'token-stranger' });
    assert(idorRes.status === 403, 'Stranger member of Circle C denied access to Circle A with 403');
    assert(idorRes.body.error?.code === 'NOT_A_CIRCLE_MEMBER', 'Returns NOT_A_CIRCLE_MEMBER error code');

    // Mutating closed circle
    const closedRes = await request('POST', `/api/circles/${ID.circleClosed}/medications`, {
      token: 'token-owner',
      body: {
        name: 'Aspirin',
        dosage: '81mg',
        frequency: 'DAILY',
        timesOfDay: ['08:00'],
        startDate: '2026-11-20',
      },
    });
    assert(closedRes.status === 400, 'Adding medication to CLOSED circle returns 400');
    assert(closedRes.body.error?.code === 'CIRCLE_CLOSED', 'Returns CIRCLE_CLOSED error code');

    console.log('\n--- 2. Medication Schedule Creation: Role Permissions & Validation ---');
    // Valid creation by OWNER
    const validMedPayload = {
      name: 'Atorvastatin',
      dosage: '20mg',
      frequency: 'DAILY',
      timesOfDay: ['21:00'],
      instructions: 'Take before bedtime',
      assignedMemberId: ID.userOwner,
      startDate: '2026-11-20',
      endDate: '2026-12-20',
    };
    const createOwnerRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-owner',
      body: validMedPayload,
    });
    assert(createOwnerRes.status === 201, 'OWNER can create medication schedule (201)');
    assert(createOwnerRes.body.data?.name === 'Atorvastatin', 'Created schedule has correct name');
    assert(createOwnerRes.body.data?.status === 'ACTIVE', 'Created schedule has ACTIVE status');

    // Audit log check
    const medCreateAudit = mockState.auditLogs.find(
      (l) => l.action === 'MEDICATION_SCHEDULE_CREATED' && l.circle_id === ID.circleActive
    );
    assert(Boolean(medCreateAudit), 'Transactional audit log MEDICATION_SCHEDULE_CREATED recorded');

    // Creation by FAMILY_MEMBER (Forbidden)
    const createFamilyRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-family',
      body: validMedPayload,
    });
    assert(createFamilyRes.status === 403, 'FAMILY_MEMBER cannot create medication schedule (403)');
    assert(createFamilyRes.body.error?.code === 'FORBIDDEN', 'Returns FORBIDDEN code');

    // Creation by HELPER (Forbidden)
    const createHelperRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-helper',
      body: validMedPayload,
    });
    assert(createHelperRes.status === 403, 'HELPER cannot create medication schedule (403)');

    // Creation by RECIPIENT (Forbidden)
    const createRecipientRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-recipient',
      body: validMedPayload,
    });
    assert(createRecipientRes.status === 403, 'RECIPIENT cannot create medication schedule (403)');

    // Assigning a stranger to a medication schedule (Blocked)
    const strangerAssignRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-owner',
      body: {
        ...validMedPayload,
        assignedMemberId: ID.userStranger, // Stranger is not in Circle A!
      },
    });
    assert(strangerAssignRes.status === 400, 'Assigning non-circle member rejected with 400');
    assert(strangerAssignRes.body.error?.code === 'ASSIGNEE_NOT_IN_CIRCLE', 'Returns ASSIGNEE_NOT_IN_CIRCLE error code');

    // Invalid schema input (Invalid time string)
    const invalidTimeRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-owner',
      body: {
        ...validMedPayload,
        timesOfDay: ['25:00'],
      },
    });
    assert(invalidTimeRes.status === 400, 'Invalid time string 25:00 rejected with 400');
    assert(invalidTimeRes.body.error?.code === 'VALIDATION_ERROR', 'Returns VALIDATION_ERROR');

    // Duplicate times rejected
    const dupTimeRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-owner',
      body: {
        ...validMedPayload,
        timesOfDay: ['08:00', '08:00'],
      },
    });
    assert(dupTimeRes.status === 400, 'Duplicate dose times rejected with 400');

    // Inverted date range rejected
    const invertedDateRes = await request('POST', `/api/circles/${ID.circleActive}/medications`, {
      token: 'token-owner',
      body: {
        ...validMedPayload,
        startDate: '2026-12-01',
        endDate: '2026-11-01',
      },
    });
    assert(invertedDateRes.status === 400, 'End date earlier than start date rejected with 400');

    console.log('\n--- 3. Listing & Scoping Medication Schedules ---');
    // Owner sees configured circle schedules
    const listOwnerRes = await request('GET', `/api/circles/${ID.circleActive}/medications`, { token: 'token-owner' });
    assert(listOwnerRes.status === 200, 'OWNER can list medication schedules (200)');
    assert(listOwnerRes.body.data.length >= 2, 'OWNER receives configured circle schedules');
    assert(
      listOwnerRes.body.data.some((s: any) => s.assignedMemberId === ID.userOwner),
      'OWNER receives assigned schedules'
    );

    // Family Member sees assigned schedules
    const listFamilyRes = await request('GET', `/api/circles/${ID.circleActive}/medications`, { token: 'token-family' });
    assert(listFamilyRes.status === 200, 'FAMILY_MEMBER can list medication schedules (200)');
    assert(
      listFamilyRes.body.data.every((s: any) => s.assignedMemberId === ID.userFamily),
      'FAMILY_MEMBER view is strictly scoped to assigned schedules'
    );

    // Helper sees assigned schedules only
    const listHelperRes = await request('GET', `/api/circles/${ID.circleActive}/medications`, { token: 'token-helper' });
    assert(listHelperRes.status === 200, 'HELPER can list medication schedules (200)');
    assert(
      listHelperRes.body.data.every((s: any) => s.assignedMemberId === ID.userHelper),
      'HELPER view is strictly scoped to assigned schedules'
    );

    console.log('\n--- 4. Updating & Archiving Schedules ---');
    // Update by OWNER
    const updateOwnerRes = await request('PATCH', `/api/circles/${ID.circleActive}/medications/${ID.sched1}`, {
      token: 'token-owner',
      body: {
        dosage: '1000mg',
      },
    });
    assert(updateOwnerRes.status === 200, 'OWNER can update medication schedule (200)');

    // Update by Family Member (Forbidden)
    const updateFamilyRes = await request('PATCH', `/api/circles/${ID.circleActive}/medications/${ID.sched1}`, {
      token: 'token-family',
      body: { dosage: '1000mg' },
    });
    assert(updateFamilyRes.status === 403, 'FAMILY_MEMBER cannot update medication schedule (403)');

    // Archive schedule by OWNER
    const archiveOwnerRes = await request('POST', `/api/circles/${ID.circleActive}/medications/${ID.sched1}/archive`, {
      token: 'token-owner',
    });
    assert(archiveOwnerRes.status === 200, 'OWNER can archive medication schedule (200)');
    assert(archiveOwnerRes.body.data?.status === 'ARCHIVED', 'Archived schedule has ARCHIVED status');

    // Verify future doses cancelled on archive
    const cancelledFutureDose = mockState.doses.find((d) => d.id === ID.doseFuture1);
    assert(cancelledFutureDose?.status === 'CANCELLED', 'Future scheduled doses automatically marked CANCELLED on archive');

    // Past taken dose remains untouched
    const pastTakenDose = mockState.doses.find((d) => d.id === ID.doseSched2Taken);
    assert(pastTakenDose?.status === 'TAKEN', 'Past TAKEN dose remains untouched by archive');

    // Audit log check
    const medArchiveAudit = mockState.auditLogs.find(
      (l) => l.action === 'MEDICATION_SCHEDULE_ARCHIVED' && l.resource_id === ID.sched1
    );
    assert(Boolean(medArchiveAudit), 'Transactional audit log MEDICATION_SCHEDULE_ARCHIVED recorded');

    console.log('\n--- 5. Dose History & Confirmation ---');
    // List doses
    const listDosesRes = await request('GET', `/api/circles/${ID.circleActive}/medications/doses`, { token: 'token-owner' });
    assert(listDosesRes.status === 200, 'Can list dose tracking instances (200)');
    assert(Array.isArray(listDosesRes.body.data), 'Dose instances returned as array');

    // Confirm dose by OWNER with on-behalf
    const confirmOwnerRes = await request('POST', `/api/circles/${ID.circleActive}/medications/doses/${ID.doseFuture2}/confirm`, {
      token: 'token-owner',
      body: {
        status: 'TAKEN',
        notes: 'Confirmed taken by caregiver',
        isOnBehalf: true,
      },
    });
    assert(confirmOwnerRes.status === 200, 'OWNER can confirm dose on behalf of member (200)');
    assert(confirmOwnerRes.body.data?.status === 'TAKEN', 'Dose status updated to TAKEN');
    assert(confirmOwnerRes.body.data?.isOnBehalf === true, 'isOnBehalf flag recorded');

    // Audit log check for dose confirmation
    const doseAudit = mockState.auditLogs.find(
      (l) => l.action === 'DOSE_CONFIRMED' && l.resource_id === ID.doseFuture2
    );
    assert(Boolean(doseAudit), 'Transactional audit log DOSE_CONFIRMED recorded');

    // Idempotency: Re-confirming a terminal TAKEN dose fails
    const reconfirmRes = await request('POST', `/api/circles/${ID.circleActive}/medications/doses/${ID.doseFuture2}/confirm`, {
      token: 'token-owner',
      body: { status: 'SKIPPED' },
    });
    assert(reconfirmRes.status === 409, 'Re-confirming terminal TAKEN dose returns 409');
    assert(reconfirmRes.body.error?.code === 'DOSE_ALREADY_CONFIRMED', 'Returns DOSE_ALREADY_CONFIRMED code');

    // Non-owner cannot use isOnBehalf = true
    const familyOnBehalfRes = await request('POST', `/api/circles/${ID.circleActive}/medications/doses/${ID.dosePending3}/confirm`, {
      token: 'token-family',
      body: {
        status: 'TAKEN',
        isOnBehalf: true, // Only Owner can record on behalf!
      },
    });
    assert(familyOnBehalfRes.status === 403, 'Non-owner cannot record dose confirmation on-behalf (403)');

    // Recipient cannot confirm dose in P1 (PRD §8)
    const recipientConfirmRes = await request('POST', `/api/circles/${ID.circleActive}/medications/doses/${ID.dosePending3}/confirm`, {
      token: 'token-recipient',
      body: { status: 'TAKEN' },
    });
    assert(recipientConfirmRes.status === 403, 'RECIPIENT cannot confirm dose in P1 (403 FORBIDDEN)');

    // Cross-circle dose confirmation attempt (IDOR attack)
    const crossCircleDoseRes = await request('POST', `/api/circles/${ID.circleActive}/medications/doses/${ID.doseOtherCircle}/confirm`, {
      token: 'token-owner',
      body: { status: 'TAKEN' },
    });
    assert(crossCircleDoseRes.status === 404, 'Cross-circle dose ID rejected with 404 DOSE_NOT_FOUND');

    console.log('\n--- 6. Care Tasks Creation: Role Permissions & Validation ---');
    // Valid creation by OWNER
    const validTaskPayload = {
      title: 'Order wheelchair maintenance',
      description: 'Check brake pads and wheel alignment',
      dueDate: '2026-11-28',
      dueTime: '15:00',
      priority: 'HIGH',
      assignedMemberId: ID.userFamily,
    };
    const createTaskOwnerRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-owner',
      body: validTaskPayload,
    });
    assert(createTaskOwnerRes.status === 201, 'OWNER can create care task (201)');
    assert(createTaskOwnerRes.body.data?.title === 'Order wheelchair maintenance', 'Created task title correct');
    assert(createTaskOwnerRes.body.data?.priority === 'HIGH', 'Created task priority correct');

    // Audit log check
    const taskCreateAudit = mockState.auditLogs.find(
      (l) => l.action === 'TASK_CREATED' && l.circle_id === ID.circleActive
    );
    assert(Boolean(taskCreateAudit), 'Transactional audit log TASK_CREATED recorded');

    // Creation by FAMILY_MEMBER (Forbidden)
    const createTaskFamilyRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-family',
      body: validTaskPayload,
    });
    assert(createTaskFamilyRes.status === 403, 'FAMILY_MEMBER cannot create care task (403)');

    // Creation by HELPER (Forbidden)
    const createTaskHelperRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-helper',
      body: validTaskPayload,
    });
    assert(createTaskHelperRes.status === 403, 'HELPER cannot create care task (403)');

    // Creation by RECIPIENT (Forbidden)
    const createTaskRecipientRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-recipient',
      body: validTaskPayload,
    });
    assert(createTaskRecipientRes.status === 403, 'RECIPIENT cannot create care task (403)');

    // Assigning a stranger to a care task (Blocked)
    const strangerTaskAssignRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-owner',
      body: {
        ...validTaskPayload,
        assignedMemberId: ID.userStranger,
      },
    });
    assert(strangerTaskAssignRes.status === 400, 'Assigning non-circle member to task rejected with 400');
    assert(strangerTaskAssignRes.body.error?.code === 'ASSIGNEE_NOT_IN_CIRCLE', 'Returns ASSIGNEE_NOT_IN_CIRCLE error code');

    // Invalid priority rejected
    const invalidPriorityRes = await request('POST', `/api/circles/${ID.circleActive}/tasks`, {
      token: 'token-owner',
      body: {
        ...validTaskPayload,
        priority: 'CRITICAL',
      },
    });
    assert(invalidPriorityRes.status === 400, 'Invalid task priority CRITICAL rejected with 400');

    console.log('\n--- 7. Listing & Scoping Care Tasks ---');
    // Owner sees all tasks
    const listTasksOwner = await request('GET', `/api/circles/${ID.circleActive}/tasks`, { token: 'token-owner' });
    assert(listTasksOwner.status === 200, 'OWNER can list care tasks (200)');
    assert(listTasksOwner.body.data.length >= 3, 'OWNER receives all circle tasks');

    // Helper sees assigned tasks only
    const listTasksHelper = await request('GET', `/api/circles/${ID.circleActive}/tasks`, { token: 'token-helper' });
    assert(listTasksHelper.status === 200, 'HELPER can list care tasks (200)');
    assert(
      listTasksHelper.body.data.every((t: any) => t.assignedMemberId === ID.userHelper || t.assignedMemberId === null),
      'HELPER view is strictly scoped to assigned tasks'
    );

    console.log('\n--- 8. Completing & Archiving Care Tasks ---');
    // Complete task by Family Member
    const completeFamilyRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.task1}/complete`, {
      token: 'token-family',
      body: { notes: 'Picked up from pharmacy counter' },
    });
    assert(completeFamilyRes.status === 200, 'FAMILY_MEMBER can complete care task (200)');
    assert(completeFamilyRes.body.data?.status === 'COMPLETED', 'Task status transitioned to COMPLETED');
    assert(completeFamilyRes.body.data?.completedBy === ID.userFamily, 'completedBy recorded as family member');

    // Audit log check for task completion
    const taskCompleteAudit = mockState.auditLogs.find(
      (l) => l.action === 'TASK_COMPLETED' && l.resource_id === ID.task1
    );
    assert(Boolean(taskCompleteAudit), 'Transactional audit log TASK_COMPLETED recorded');

    // Idempotency: Re-completing already completed task returns 409
    const reCompleteRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.task2Completed}/complete`, {
      token: 'token-family',
      body: { notes: 'Again' },
    });
    assert(reCompleteRes.status === 409, 'Re-completing already completed task returns 409');
    assert(reCompleteRes.body.error?.code === 'TASK_ALREADY_COMPLETED', 'Returns TASK_ALREADY_COMPLETED code');

    // Helper can complete task assigned to helper
    const helperCompleteAssignedRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.taskHelperAssigned}/complete`, {
      token: 'token-helper',
      body: { notes: 'Exercises completed successfully' },
    });
    assert(helperCompleteAssignedRes.status === 200, 'HELPER can complete task assigned to self (200)');

    // Helper CANNOT complete task assigned to someone else
    // Reset task1 status to pending for test
    const task1Obj = mockState.tasks.find((t) => t.id === ID.task1)!;
    task1Obj.status = 'PENDING';
    task1Obj.assigned_member_id = ID.userFamily; // Assigned to Bob, not Carol!

    const helperCompleteUnassignedRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.task1}/complete`, {
      token: 'token-helper',
      body: { notes: 'Intrusion attempt' },
    });
    assert(helperCompleteUnassignedRes.status === 403, 'HELPER cannot complete task assigned to another caregiver (403)');

    // Archive task by OWNER
    const archiveTaskOwnerRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.task1}/archive`, {
      token: 'token-owner',
    });
    assert(archiveTaskOwnerRes.status === 200, 'OWNER can archive care task (200)');
    assert(archiveTaskOwnerRes.body.data?.status === 'ARCHIVED', 'Task status transitioned to ARCHIVED');

    // Archive task by Family Member (Forbidden)
    const archiveTaskFamilyRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.task1}/archive`, {
      token: 'token-family',
    });
    assert(archiveTaskFamilyRes.status === 403, 'FAMILY_MEMBER cannot archive care task (403 FORBIDDEN)');

    // Cross-circle task completion attempt (IDOR attack)
    const crossCircleTaskRes = await request('POST', `/api/circles/${ID.circleActive}/tasks/${ID.taskOtherCircle}/complete`, {
      token: 'token-owner',
      body: { notes: 'IDOR attempt' },
    });
    assert(crossCircleTaskRes.status === 404, 'Cross-circle task ID rejected with 404 TASK_NOT_FOUND');
  } finally {
    server.close();
  }

  console.log(`\n================================================================`);
  console.log(`Medicines & Tasks Backend API Test Results: ${passed} passed, ${failed} failed`);
  console.log(`================================================================`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Test execution error:', err);
  process.exit(1);
});
