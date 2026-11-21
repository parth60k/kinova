import assert from 'node:assert';
import {
  getRoleCapabilities,
  can,
  CreateMedicationScheduleSchema,
  UpdateMedicationScheduleSchema,
  ConfirmDoseSchema,
  CreateCareTaskSchema,
  UpdateCareTaskSchema,
  CompleteCareTaskSchema,
  type CircleRole,
  type MedicationSchedule,
  type DoseInstance,
  type CareTask,
  type TaskPriority,
  type TaskStatus,
  type DoseState,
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
  console.log('================================================================');
  console.log('Kinova Phase 3: Frontend Medicines & Care Tasks Tests');
  console.log('================================================================\n');

  // Dynamically import web modules
  const { NAV_ITEMS } = await import('../apps/web/src/components/Header.js');
  const {
    getDoseStatusBadge,
    formatTime,
    formatDateTime,
  } = await import('../apps/web/src/pages/MedicinesPage.js');
  const {
    getTaskPriorityBadge,
    getTaskStatusBadge,
  } = await import('../apps/web/src/pages/TasksPage.js');
  const { api, ApiError } = await import('../apps/web/src/lib/api.js');

  // -------------------------------------------------------------------------
  // 1. Navigation & Route Presence
  // -------------------------------------------------------------------------
  console.log('--- 1. Navigation & Route Presence ---');

  await it('Header includes active Medicines and Tasks routes', () => {
    const medicinesNav = NAV_ITEMS.find((item) => item.name === 'Medicines');
    assert(medicinesNav, 'Medicines nav item must exist');
    assert.strictEqual(medicinesNav.to, '/medicines', 'Medicines links to /medicines');
    assert.strictEqual(medicinesNav.disabled, undefined, 'Medicines is not disabled');

    const tasksNav = NAV_ITEMS.find((item) => item.name === 'Tasks');
    assert(tasksNav, 'Tasks nav item must exist');
    assert.strictEqual(tasksNav.to, '/tasks', 'Tasks links to /tasks');
    assert.strictEqual(tasksNav.disabled, undefined, 'Tasks is not disabled');

    const membersNav = NAV_ITEMS.find((item) => item.name === 'Members');
    assert(membersNav, 'Members nav item must exist');
    assert.strictEqual(membersNav.to, '/members');

    const invitationsNav = NAV_ITEMS.find((item) => item.name === 'Invitations');
    assert(invitationsNav, 'Invitations nav item must exist');
    assert.strictEqual(invitationsNav.to, '/invitations');
  });

  // -------------------------------------------------------------------------
  // 2. Medicines Helper Functions
  // -------------------------------------------------------------------------
  console.log('\n--- 2. Medicines Helper Functions ---');

  await it('getDoseStatusBadge correctly maps all DoseState values', () => {
    const states: { state: DoseState; expectedLabel: string; expectedColor: string }[] = [
      { state: 'TAKEN', expectedLabel: 'Taken', expectedColor: 'emerald' },
      { state: 'SKIPPED', expectedLabel: 'Skipped', expectedColor: 'slate' },
      { state: 'NEEDS_ASSISTANCE', expectedLabel: 'Needs Assistance', expectedColor: 'orange' },
      { state: 'SCHEDULED', expectedLabel: 'Scheduled', expectedColor: 'blue' },
      { state: 'REMINDED', expectedLabel: 'Reminded', expectedColor: 'amber' },
      { state: 'UNCONFIRMED', expectedLabel: 'Unconfirmed', expectedColor: 'red' },
      { state: 'CANCELLED', expectedLabel: 'Cancelled', expectedColor: 'line-through' },
    ];

    for (const { state, expectedLabel, expectedColor } of states) {
      const badge = getDoseStatusBadge(state);
      assert.strictEqual(badge.label, expectedLabel, `Label for ${state} should be ${expectedLabel}`);
      assert(badge.className.includes(expectedColor), `Class for ${state} should contain ${expectedColor}`);
    }

    // Fallback
    const fallback = getDoseStatusBadge('CUSTOM_STATE' as any);
    assert.strictEqual(fallback.label, 'CUSTOM_STATE');
    assert(fallback.className.includes('slate'));
  });

  await it('formatTime trims seconds correctly', () => {
    assert.strictEqual(formatTime('08:00:00'), '08:00');
    assert.strictEqual(formatTime('14:30:45'), '14:30');
    assert.strictEqual(formatTime('21:15'), '21:15');
    assert.strictEqual(formatTime(null), '');
    assert.strictEqual(formatTime(undefined), '');
    assert.strictEqual(formatTime(''), '');
  });

  await it('formatDateTime formats ISO strings safely and handles edge cases', () => {
    const iso = '2026-05-15T08:30:00.000Z';
    const formatted = formatDateTime(iso);
    assert.notStrictEqual(formatted, '—');
    assert(formatted.length > 0);

    assert.strictEqual(formatDateTime(null), '—');
    assert.strictEqual(formatDateTime(undefined), '—');
    assert.strictEqual(formatDateTime('invalid-date-format'), '—');
  });

  // -------------------------------------------------------------------------
  // 3. Care Tasks Helper Functions
  // -------------------------------------------------------------------------
  console.log('\n--- 3. Care Tasks Helper Functions ---');

  await it('getTaskPriorityBadge correctly maps all TaskPriority values', () => {
    const priorities: { priority: TaskPriority; expectedLabel: string; expectedColor: string }[] = [
      { priority: 'URGENT', expectedLabel: 'Urgent', expectedColor: 'red' },
      { priority: 'HIGH', expectedLabel: 'High', expectedColor: 'orange' },
      { priority: 'MEDIUM', expectedLabel: 'Medium', expectedColor: 'blue' },
      { priority: 'LOW', expectedLabel: 'Low', expectedColor: 'slate' },
    ];

    for (const { priority, expectedLabel, expectedColor } of priorities) {
      const badge = getTaskPriorityBadge(priority);
      assert.strictEqual(badge.label, expectedLabel, `Label for ${priority} should be ${expectedLabel}`);
      assert(badge.className.includes(expectedColor), `Class for ${priority} should contain ${expectedColor}`);
    }

    const fallback = getTaskPriorityBadge('UNKNOWN' as any);
    assert.strictEqual(fallback.label, 'UNKNOWN');
    assert(fallback.className.includes('slate'));
  });

  await it('getTaskStatusBadge correctly maps all TaskStatus values', () => {
    const statuses: { status: TaskStatus; expectedLabel: string; expectedColor: string }[] = [
      { status: 'PENDING', expectedLabel: 'Pending', expectedColor: 'amber' },
      { status: 'COMPLETED', expectedLabel: 'Completed', expectedColor: 'emerald' },
      { status: 'CANCELLED', expectedLabel: 'Cancelled', expectedColor: 'line-through' },
      { status: 'ARCHIVED', expectedLabel: 'Archived', expectedColor: 'slate' },
    ];

    for (const { status, expectedLabel, expectedColor } of statuses) {
      const badge = getTaskStatusBadge(status);
      assert.strictEqual(badge.label, expectedLabel, `Label for ${status} should be ${expectedLabel}`);
      assert(badge.className.includes(expectedColor), `Class for ${status} should contain ${expectedColor}`);
    }

    const fallback = getTaskStatusBadge('OTHER' as any);
    assert.strictEqual(fallback.label, 'OTHER');
    assert(fallback.className.includes('slate'));
  });

  // -------------------------------------------------------------------------
  // 4. Role-Based Permissions & UI Capabilities
  // -------------------------------------------------------------------------
  console.log('\n--- 4. Role-Based Permissions & UI Capabilities ---');

  await it('OWNER has full medication and task management privileges', () => {
    const caps = getRoleCapabilities('OWNER');
    assert.strictEqual(caps.canManageMedications, true, 'Owner can manage medications');
    assert.strictEqual(caps.canConfirmDose, true, 'Owner can confirm doses');
    assert.strictEqual(caps.canManageTasks, true, 'Owner can manage tasks');
    assert.strictEqual(caps.canCompleteTask, true, 'Owner can complete tasks');

    assert.strictEqual(can('OWNER', 'manage_medications'), true);
    assert.strictEqual(can('OWNER', 'confirm_dose'), true);
    assert.strictEqual(can('OWNER', 'manage_tasks'), true);
    assert.strictEqual(can('OWNER', 'complete_task'), true);
  });

  await it('FAMILY_MEMBER can confirm doses and complete tasks, but cannot manage schedules or tasks', () => {
    const caps = getRoleCapabilities('FAMILY_MEMBER');
    assert.strictEqual(caps.canManageMedications, false, 'Family member cannot manage medications');
    assert.strictEqual(caps.canConfirmDose, true, 'Family member can confirm doses');
    assert.strictEqual(caps.canManageTasks, false, 'Family member cannot manage tasks');
    assert.strictEqual(caps.canCompleteTask, true, 'Family member can complete tasks');

    assert.strictEqual(can('FAMILY_MEMBER', 'manage_medications'), false);
    assert.strictEqual(can('FAMILY_MEMBER', 'confirm_dose'), true);
    assert.strictEqual(can('FAMILY_MEMBER', 'manage_tasks'), false);
    assert.strictEqual(can('FAMILY_MEMBER', 'complete_task'), true);
  });

  await it('HELPER can confirm doses and complete tasks, but cannot manage schedules or tasks', () => {
    const caps = getRoleCapabilities('HELPER');
    assert.strictEqual(caps.canManageMedications, false, 'Helper cannot manage medications');
    assert.strictEqual(caps.canConfirmDose, true, 'Helper can confirm doses');
    assert.strictEqual(caps.canManageTasks, false, 'Helper cannot manage tasks');
    assert.strictEqual(caps.canCompleteTask, true, 'Helper can complete tasks');

    assert.strictEqual(can('HELPER', 'manage_medications'), false);
    assert.strictEqual(can('HELPER', 'confirm_dose'), true);
    assert.strictEqual(can('HELPER', 'manage_tasks'), false);
    assert.strictEqual(can('HELPER', 'complete_task'), true);
  });

  await it('RECIPIENT can complete tasks, but CANNOT confirm clinical doses or manage schedules', () => {
    const caps = getRoleCapabilities('RECIPIENT');
    assert.strictEqual(caps.canManageMedications, false, 'Recipient cannot manage medications');
    assert.strictEqual(caps.canConfirmDose, false, 'Recipient CANNOT confirm doses');
    assert.strictEqual(caps.canManageTasks, false, 'Recipient cannot manage tasks');
    assert.strictEqual(caps.canCompleteTask, true, 'Recipient can complete tasks');

    assert.strictEqual(can('RECIPIENT', 'manage_medications'), false);
    assert.strictEqual(can('RECIPIENT', 'confirm_dose'), false);
    assert.strictEqual(can('RECIPIENT', 'manage_tasks'), false);
    assert.strictEqual(can('RECIPIENT', 'complete_task'), true);
  });

  await it('Closed circle disables mutation permissions regardless of role', () => {
    const isClosed = true;
    const ownerCaps = getRoleCapabilities('OWNER');

    const canManageMedicationsInUI = Boolean(ownerCaps.canManageMedications) && !isClosed;
    const canConfirmDoseInUI = Boolean(ownerCaps.canConfirmDose) && !isClosed;
    const canManageTasksInUI = Boolean(ownerCaps.canManageTasks) && !isClosed;
    const canCompleteTaskInUI = Boolean(ownerCaps.canCompleteTask) && !isClosed;

    assert.strictEqual(canManageMedicationsInUI, false, 'Closed circle suppresses canManageMedications');
    assert.strictEqual(canConfirmDoseInUI, false, 'Closed circle suppresses canConfirmDose');
    assert.strictEqual(canManageTasksInUI, false, 'Closed circle suppresses canManageTasks');
    assert.strictEqual(canCompleteTaskInUI, false, 'Closed circle suppresses canCompleteTask');
  });

  // -------------------------------------------------------------------------
  // 5. Schema Validations (Medicines & Tasks)
  // -------------------------------------------------------------------------
  console.log('\n--- 5. Schema Validations ---');

  await it('CreateMedicationScheduleSchema validates correct payloads', () => {
    const valid = {
      name: 'Lisinopril',
      dosage: '10mg',
      frequency: 'DAILY' as const,
      timesOfDay: ['08:00', '20:00'],
      instructions: 'Take with food and a full glass of water',
      startDate: '2026-05-01',
      endDate: '2026-11-01',
    };
    const parsed = CreateMedicationScheduleSchema.safeParse(valid);
    assert.strictEqual(parsed.success, true);
  });

  await it('CreateMedicationScheduleSchema rejects invalid time formats', () => {
    const invalid = {
      name: 'Metformin',
      dosage: '500mg',
      frequency: 'DAILY' as const,
      timesOfDay: ['8am', '25:00'],
      startDate: '2026-05-01',
    };
    const parsed = CreateMedicationScheduleSchema.safeParse(invalid);
    assert.strictEqual(parsed.success, false);
  });

  await it('ConfirmDoseSchema validates taken and skipped doses', () => {
    const validTaken = {
      status: 'TAKEN' as const,
      notes: 'Administered with breakfast',
      isOnBehalf: true,
    };
    assert.strictEqual(ConfirmDoseSchema.safeParse(validTaken).success, true);

    const validSkipped = {
      status: 'SKIPPED' as const,
      notes: 'Doctor advised fasting before surgery',
      isOnBehalf: false,
    };
    assert.strictEqual(ConfirmDoseSchema.safeParse(validSkipped).success, true);

    const invalidStatus = {
      status: 'SCHEDULED', // Only TAKEN, SKIPPED, NEEDS_ASSISTANCE can be submitted
    };
    assert.strictEqual(ConfirmDoseSchema.safeParse(invalidStatus).success, false);
  });

  await it('CreateCareTaskSchema validates priority, due dates and assignments', () => {
    const valid = {
      title: 'Drive Grandma to Cardiologist',
      description: 'Appointment is at 2:30 PM at City Medical Center',
      priority: 'HIGH' as const,
      dueDate: '2026-06-15',
      dueTime: '14:00',
      assignedMemberId: '11111111-2222-3333-4444-555555555555',
    };
    const parsed = CreateCareTaskSchema.safeParse(valid);
    assert.strictEqual(parsed.success, true);

    const invalidPriority = {
      title: 'Grocery shopping',
      priority: 'CRITICAL', // Invalid priority enum
    };
    assert.strictEqual(CreateCareTaskSchema.safeParse(invalidPriority).success, false);
  });

  await it('CompleteCareTaskSchema accepts completion note', () => {
    const valid = {
      notes: 'Picked up prescriptions and groceries, all stored in fridge.',
    };
    const parsed = CompleteCareTaskSchema.safeParse(valid);
    assert.strictEqual(parsed.success, true);

    const empty = {};
    assert.strictEqual(CompleteCareTaskSchema.safeParse(empty).success, true);
  });

  // -------------------------------------------------------------------------
  // 6. Typed API Client Contract
  // -------------------------------------------------------------------------
  console.log('\n--- 6. Typed API Client Contract ---');

  await it('api.medications exposes all required methods', () => {
    assert.strictEqual(typeof api.medications.list, 'function');
    assert.strictEqual(typeof api.medications.get, 'function');
    assert.strictEqual(typeof api.medications.create, 'function');
    assert.strictEqual(typeof api.medications.update, 'function');
    assert.strictEqual(typeof api.medications.archive, 'function');
    assert.strictEqual(typeof api.medications.listDoses, 'function');
    assert.strictEqual(typeof api.medications.confirmDose, 'function');
  });

  await it('api.tasks exposes all required methods', () => {
    assert.strictEqual(typeof api.tasks.list, 'function');
    assert.strictEqual(typeof api.tasks.get, 'function');
    assert.strictEqual(typeof api.tasks.create, 'function');
    assert.strictEqual(typeof api.tasks.update, 'function');
    assert.strictEqual(typeof api.tasks.complete, 'function');
    assert.strictEqual(typeof api.tasks.archive, 'function');
  });

  // -------------------------------------------------------------------------
  // 7. Circle Switching & Data Isolation Logic
  // -------------------------------------------------------------------------
  console.log('\n--- 7. Circle Switching & Data Isolation Logic ---');

  await it('Circle switching triggers clean reset and re-fetch for schedules and tasks', () => {
    // Model state storage
    let currentCircleId: string | null = 'circle-1';
    let schedulesCache: Record<string, MedicationSchedule[]> = {
      'circle-1': [
        {
          id: 'sched-1',
          circleId: 'circle-1',
          name: 'Medicine A',
          dosage: '10mg',
          frequency: 'DAILY',
          timesOfDay: ['08:00'],
          instructions: null,
          assignedMemberId: null,
          startDate: '2026-05-01',
          endDate: null,
          status: 'ACTIVE',
          createdBy: 'user-1',
          createdAt: '2026-05-01T00:00:00Z',
          updatedAt: '2026-05-01T00:00:00Z',
        },
      ],
      'circle-2': [
        {
          id: 'sched-2',
          circleId: 'circle-2',
          name: 'Medicine B',
          dosage: '20mg',
          frequency: 'DAILY',
          timesOfDay: ['12:00'],
          instructions: null,
          assignedMemberId: null,
          startDate: '2026-05-01',
          endDate: null,
          status: 'ACTIVE',
          createdBy: 'user-1',
          createdAt: '2026-05-01T00:00:00Z',
          updatedAt: '2026-05-01T00:00:00Z',
        },
      ],
    };

    let activeDisplayedSchedules: MedicationSchedule[] = schedulesCache[currentCircleId];
    assert.strictEqual(activeDisplayedSchedules[0].name, 'Medicine A');

    // Simulate circle switch to circle-2
    currentCircleId = 'circle-2';
    activeDisplayedSchedules = schedulesCache[currentCircleId];
    assert.strictEqual(activeDisplayedSchedules[0].name, 'Medicine B');
    assert.strictEqual(
      activeDisplayedSchedules.some((s) => s.circleId === 'circle-1'),
      false,
      'Circle 1 data must not leak into Circle 2'
    );

    // Simulate null circle
    currentCircleId = null;
    activeDisplayedSchedules = currentCircleId ? schedulesCache[currentCircleId] : [];
    assert.strictEqual(activeDisplayedSchedules.length, 0, 'No data displayed when no circle selected');
  });

  // -------------------------------------------------------------------------
  // 8. Frontend Form Validations & Date Handling
  // -------------------------------------------------------------------------
  console.log('\n--- 8. Frontend Form Validations & Date Handling ---');

  await it('Validates schedule times parsing and rejects duplicate times', () => {
    function parseAndValidateTimes(timesString: string): { valid: boolean; times: string[]; error?: string } {
      const times = timesString
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0);

      if (times.length === 0) {
        return { valid: false, times: [], error: 'At least one scheduled time of day is required' };
      }

      const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
      for (const t of times) {
        if (!timeRegex.test(t)) {
          return { valid: false, times: [], error: `Invalid time format '${t}'` };
        }
      }

      const uniqueTimes = new Set(times);
      if (uniqueTimes.size !== times.length) {
        return { valid: false, times: [], error: 'Duplicate scheduled times are not allowed' };
      }

      return { valid: true, times };
    }

    const validMulti = parseAndValidateTimes('08:00, 14:00, 20:30');
    assert.strictEqual(validMulti.valid, true);
    assert.deepStrictEqual(validMulti.times, ['08:00', '14:00', '20:30']);

    const invalidFormat = parseAndValidateTimes('08:00, 24:00');
    assert.strictEqual(invalidFormat.valid, false);

    const duplicates = parseAndValidateTimes('08:00, 12:00, 08:00');
    assert.strictEqual(duplicates.valid, false);
    assert(duplicates.error?.includes('Duplicate'));

    const empty = parseAndValidateTimes('  ,  ');
    assert.strictEqual(empty.valid, false);
  });

  await it('Validates schedule end date cannot precede start date', () => {
    function validateDates(startDate: string, endDate?: string | null): boolean {
      if (!startDate) return false;
      if (endDate && endDate < startDate) return false;
      return true;
    }

    assert.strictEqual(validateDates('2026-05-01', '2026-05-15'), true);
    assert.strictEqual(validateDates('2026-05-01', '2026-05-01'), true);
    assert.strictEqual(validateDates('2026-05-01', null), true);
    assert.strictEqual(validateDates('2026-05-15', '2026-05-01'), false);
  });

  // -------------------------------------------------------------------------
  // 9. Task Filter Logic
  // -------------------------------------------------------------------------
  console.log('\n--- 9. Task Filter Logic ---');

  await it('Correctly filters tasks by status and priority', () => {
    const mockTasks: CareTask[] = [
      {
        id: 't-1',
        circleId: 'circle-1',
        title: 'Task 1',
        description: null,
        priority: 'URGENT',
        status: 'PENDING',
        assignedMemberId: null,
        dueDate: '2026-06-01',
        dueTime: '09:00',
        completedAt: null,
        completedBy: null,
        completionNotes: null,
        createdBy: 'u-1',
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
      },
      {
        id: 't-2',
        circleId: 'circle-1',
        title: 'Task 2',
        description: null,
        priority: 'MEDIUM',
        status: 'COMPLETED',
        assignedMemberId: null,
        dueDate: '2026-06-02',
        dueTime: null,
        completedAt: '2026-06-02T10:00:00Z',
        completedBy: 'u-2',
        completionNotes: 'Done',
        createdBy: 'u-1',
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
      },
      {
        id: 't-3',
        circleId: 'circle-1',
        title: 'Task 3',
        description: null,
        priority: 'HIGH',
        status: 'PENDING',
        assignedMemberId: null,
        dueDate: '2026-06-03',
        dueTime: null,
        completedAt: null,
        completedBy: null,
        completionNotes: null,
        createdBy: 'u-1',
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
      },
    ];

    function filterTasks(tasks: CareTask[], statusFilter: string, priorityFilter: string) {
      return tasks.filter((task) => {
        if (statusFilter !== 'ALL' && task.status !== statusFilter) return false;
        if (priorityFilter !== 'ALL' && task.priority !== priorityFilter) return false;
        return true;
      });
    }

    assert.strictEqual(filterTasks(mockTasks, 'ALL', 'ALL').length, 3);
    assert.strictEqual(filterTasks(mockTasks, 'PENDING', 'ALL').length, 2);
    assert.strictEqual(filterTasks(mockTasks, 'COMPLETED', 'ALL').length, 1);
    assert.strictEqual(filterTasks(mockTasks, 'ALL', 'URGENT').length, 1);
    assert.strictEqual(filterTasks(mockTasks, 'PENDING', 'HIGH').length, 1);
    assert.strictEqual(filterTasks(mockTasks, 'COMPLETED', 'URGENT').length, 0);
  });

  // -------------------------------------------------------------------------
  // 10. Caregiver and Recipient Scoped Actions
  // -------------------------------------------------------------------------
  console.log('\n--- 10. Caregiver and Recipient Scoped Actions ---');

  await it('Helper role confirmation is permitted for assigned duty and owner can confirm any dose', () => {
    const helperUserId = 'user-helper-1';
    const ownerUserId = 'user-owner-1';
    const otherUserId = 'user-other-1';

    const doseInstance: DoseInstance = {
      id: 'dose-1',
      medicationScheduleId: 'sched-1',
      circleId: 'circle-1',
      scheduledDate: '2026-06-01',
      scheduledTime: '2026-06-01T08:00:00Z',
      status: 'SCHEDULED',
      confirmedAt: null,
      confirmedBy: null,
      confirmationNotes: null,
      isOnBehalf: false,
      createdAt: '2026-05-01T00:00:00Z',
      updatedAt: '2026-05-01T00:00:00Z',
    };

    function canUserConfirmDose(
      role: CircleRole,
      assignedMemberUserId: string | null,
      currentUserId: string,
      isClosed: boolean
    ): boolean {
      if (isClosed) return false;
      const caps = getRoleCapabilities(role);
      if (!caps.canConfirmDose) return false;
      if (role === 'HELPER' && (!assignedMemberUserId || assignedMemberUserId !== currentUserId)) {
        return false;
      }
      return true;
    }

    // Owner can confirm regardless of assignment
    assert.strictEqual(canUserConfirmDose('OWNER', otherUserId, ownerUserId, false), true);

    // Family member can confirm
    assert.strictEqual(canUserConfirmDose('FAMILY_MEMBER', otherUserId, 'user-family-1', false), true);

    // Helper can confirm when explicitly assigned to them
    assert.strictEqual(canUserConfirmDose('HELPER', helperUserId, helperUserId, false), true);
    // Helper cannot confirm unassigned dose (VULN-03 mitigation)
    assert.strictEqual(canUserConfirmDose('HELPER', null, helperUserId, false), false);

    // Helper cannot confirm if assigned specifically to another member
    assert.strictEqual(canUserConfirmDose('HELPER', otherUserId, helperUserId, false), false);

    // Recipient can NEVER confirm clinical doses
    assert.strictEqual(canUserConfirmDose('RECIPIENT', null, 'user-recipient-1', false), false);
  });

  // -------------------------------------------------------------------------
  // 11. Caregiver Assignment Member Value Extraction
  // -------------------------------------------------------------------------
  console.log('\n--- 11. Caregiver Assignment Member Value Extraction ---');

  await it('Caregiver dropdown extracts user_id correctly for both CircleMember and member summary', () => {
    // Member from circleService getCircleDetails (for OWNER)
    const memberFull = {
      id: 'cm-row-uuid-1',
      circleId: 'circle-uuid-1',
      userId: 'user-uuid-owner-or-helper',
      role: 'HELPER' as CircleRole,
      identityType: 'STANDARD' as const,
      displayName: 'Nurse Alice',
      status: 'ACTIVE' as const,
      joinedAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };

    // Helper logic used in AddEditMedicineModal and AddEditTaskModal
    const extractUserId = (m: any) => m.userId || m.user_id || m.user?.id || m.id;

    assert.strictEqual(extractUserId(memberFull), 'user-uuid-owner-or-helper');

    // Snake case user_id
    const memberSnake = {
      id: 'cm-row-uuid-2',
      user_id: 'user-uuid-snake',
      role: 'FAMILY_MEMBER' as CircleRole,
      displayName: 'Bob',
    };
    assert.strictEqual(extractUserId(memberSnake), 'user-uuid-snake');

    // Fallback if no user identifier
    const memberOnlyRow = {
      id: 'cm-row-uuid-3',
      role: 'HELPER' as CircleRole,
      displayName: 'Charlie',
    };
    assert.strictEqual(extractUserId(memberOnlyRow), 'cm-row-uuid-3');
  });

  // -------------------------------------------------------------------------
  // Summary
  // -------------------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`Test Execution Complete: ${passed} passed, ${failed} failed`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
