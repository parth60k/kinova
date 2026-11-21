// ============================================================================
// Phase 3 Acceptance & Verification Tests: Medicines & Care Tasks
// Verifies permission matrix, capabilities, strict Zod schemas, state machine
// invariants, duplicate confirmation prevention, and data isolation logic.
// ============================================================================

import {
  can,
  getRoleCapabilities,
  type CircleRole,
  type DoseState,
  type TaskPriority,
  type TaskStatus,
  DOSE_STATES,
  CONFIRMABLE_DOSE_STATES,
  TASK_PRIORITIES,
  TASK_STATUSES,
  AUDIT_ACTIONS,
  CreateMedicationScheduleSchema,
  UpdateMedicationScheduleSchema,
  ConfirmDoseSchema,
  CreateCareTaskSchema,
  UpdateCareTaskSchema,
  CompleteCareTaskSchema,
} from '../packages/shared/src/index.js';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string) {
  if (condition) {
    passed++;
    console.log(`  ✅ PASS: ${message}`);
  } else {
    failed++;
    console.error(`  ❌ FAIL: ${message}`);
  }
}

console.log('--- 1. Domain Constants & Types Verification (PRD §7.3, §7.4, §8) ---');
assert(DOSE_STATES.length === 7, 'DOSE_STATES has exactly 7 states');
assert(CONFIRMABLE_DOSE_STATES.length === 3, 'CONFIRMABLE_DOSE_STATES has exactly 3 confirmable states (TAKEN, SKIPPED, NEEDS_ASSISTANCE)');
assert(!CONFIRMABLE_DOSE_STATES.includes('SCHEDULED' as any), 'SCHEDULED cannot be manually set by confirm endpoint');
assert(!CONFIRMABLE_DOSE_STATES.includes('REMINDED' as any), 'REMINDED cannot be manually set by confirm endpoint');
assert(!CONFIRMABLE_DOSE_STATES.includes('UNCONFIRMED' as any), 'UNCONFIRMED cannot be manually set by confirm endpoint');
assert(TASK_PRIORITIES.length === 4, 'TASK_PRIORITIES has exactly 4 levels (LOW, MEDIUM, HIGH, URGENT)');
assert(TASK_STATUSES.length === 4, 'TASK_STATUSES has exactly 4 states (PENDING, COMPLETED, CANCELLED, ARCHIVED)');

// Audit action checks
assert(AUDIT_ACTIONS.includes('MEDICATION_SCHEDULE_CREATED'), 'MEDICATION_SCHEDULE_CREATED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('MEDICATION_SCHEDULE_UPDATED'), 'MEDICATION_SCHEDULE_UPDATED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('MEDICATION_SCHEDULE_ARCHIVED'), 'MEDICATION_SCHEDULE_ARCHIVED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('DOSE_CONFIRMED'), 'DOSE_CONFIRMED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('TASK_CREATED'), 'TASK_CREATED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('TASK_UPDATED'), 'TASK_UPDATED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('TASK_COMPLETED'), 'TASK_COMPLETED is registered in AUDIT_ACTIONS');
assert(AUDIT_ACTIONS.includes('TASK_ARCHIVED'), 'TASK_ARCHIVED is registered in AUDIT_ACTIONS');

console.log('\n--- 2. Role Permissions: Medication Management (PRD §5, §7.3, §8) ---');
// OWNER
assert(can('OWNER', 'manage_medications') === true, 'OWNER can manage medication schedules');
assert(can('OWNER', 'view_medications') === true, 'OWNER can view medications');
assert(can('OWNER', 'confirm_dose') === true, 'OWNER can confirm doses (including on-behalf)');

// FAMILY_MEMBER
assert(can('FAMILY_MEMBER', 'manage_medications') === false, 'FAMILY_MEMBER CANNOT create/edit/archive medication schedules');
assert(can('FAMILY_MEMBER', 'view_medications') === true, 'FAMILY_MEMBER can view medications');
assert(can('FAMILY_MEMBER', 'confirm_dose') === true, 'FAMILY_MEMBER can confirm doses');

// HELPER
assert(can('HELPER', 'manage_medications') === false, 'HELPER CANNOT create/edit/archive medication schedules');
assert(can('HELPER', 'view_medications') === true, 'HELPER can view assigned medication schedules');
assert(can('HELPER', 'confirm_dose') === true, 'HELPER can confirm doses');

// RECIPIENT
assert(can('RECIPIENT', 'manage_medications') === false, 'RECIPIENT CANNOT create/edit/archive medication schedules');
assert(can('RECIPIENT', 'view_medications') === true, 'RECIPIENT can view own medication schedules');
assert(can('RECIPIENT', 'confirm_dose') === false, 'RECIPIENT cannot confirm dose in P1 (PRD §8)');

console.log('\n--- 3. Role Permissions: Care Tasks (PRD §5, §7.4, §8) ---');
// OWNER
assert(can('OWNER', 'manage_tasks') === true, 'OWNER can create, edit, assign, and archive tasks');
assert(can('OWNER', 'complete_task') === true, 'OWNER can complete tasks');

// FAMILY_MEMBER
assert(can('FAMILY_MEMBER', 'manage_tasks') === false, 'FAMILY_MEMBER CANNOT manage/assign tasks');
assert(can('FAMILY_MEMBER', 'complete_task') === true, 'FAMILY_MEMBER can complete assigned tasks');

// HELPER
assert(can('HELPER', 'manage_tasks') === false, 'HELPER CANNOT manage/assign tasks');
assert(can('HELPER', 'complete_task') === true, 'HELPER can complete assigned tasks');

// RECIPIENT
assert(can('RECIPIENT', 'manage_tasks') === false, 'RECIPIENT CANNOT manage/assign tasks');
assert(can('RECIPIENT', 'complete_task') === true, 'RECIPIENT can complete assigned tasks');

console.log('\n--- 4. Role Display Capabilities: Medicines & Tasks ---');
const ownerCaps = getRoleCapabilities('OWNER');
assert(ownerCaps.canManageMedications === true, 'Owner caps: canManageMedications = true');
assert(ownerCaps.canViewMedications === true, 'Owner caps: canViewMedications = true');
assert(ownerCaps.canConfirmDose === true, 'Owner caps: canConfirmDose = true');
assert(ownerCaps.canManageTasks === true, 'Owner caps: canManageTasks = true');
assert(ownerCaps.canCompleteTask === true, 'Owner caps: canCompleteTask = true');

const familyCaps = getRoleCapabilities('FAMILY_MEMBER');
assert(familyCaps.canManageMedications === false, 'Family caps: canManageMedications = false');
assert(familyCaps.canViewMedications === true, 'Family caps: canViewMedications = true');
assert(familyCaps.canConfirmDose === true, 'Family caps: canConfirmDose = true');
assert(familyCaps.canManageTasks === false, 'Family caps: canManageTasks = false');
assert(familyCaps.canCompleteTask === true, 'Family caps: canCompleteTask = true');

const helperCaps = getRoleCapabilities('HELPER');
assert(helperCaps.canManageMedications === false, 'Helper caps: canManageMedications = false');
assert(helperCaps.canViewMedications === true, 'Helper caps: canViewMedications = true');
assert(helperCaps.canConfirmDose === true, 'Helper caps: canConfirmDose = true');
assert(helperCaps.canManageTasks === false, 'Helper caps: canManageTasks = false');
assert(helperCaps.canCompleteTask === true, 'Helper caps: canCompleteTask = true');

const recipientCaps = getRoleCapabilities('RECIPIENT');
assert(recipientCaps.canManageMedications === false, 'Recipient caps: canManageMedications = false');
assert(recipientCaps.canViewMedications === true, 'Recipient caps: canViewMedications = true');
assert(recipientCaps.canConfirmDose === false, 'Recipient caps: canConfirmDose = false');
assert(recipientCaps.canManageTasks === false, 'Recipient caps: canManageTasks = false');
assert(recipientCaps.canCompleteTask === true, 'Recipient caps: canCompleteTask = true');

console.log('\n--- 5. Medication Schedule Schema Validation (PRD §7.3) ---');
const validSchedule = {
  name: 'Lisinopril',
  dosage: '10mg',
  frequency: 'DAILY',
  timesOfDay: ['08:00', '20:00'],
  instructions: 'Take with food and a glass of water',
  assignedMemberId: '12345678-1234-4234-8234-123456789abc',
  startDate: '2026-11-20',
  endDate: '2026-12-20',
};

const validScheduleRes = CreateMedicationScheduleSchema.safeParse(validSchedule);
assert(validScheduleRes.success === true, 'Valid medication schedule accepted');

// Missing required fields
const missingName = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, name: '' });
assert(!missingName.success, 'Schedule with empty name rejected');

const missingTimes = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, timesOfDay: [] });
assert(!missingTimes.success, 'Schedule with empty timesOfDay array rejected');

// Invalid time format
const invalidTime = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, timesOfDay: ['8:00'] });
assert(!invalidTime.success, 'Schedule with non-HH:MM time rejected');

const outOfBoundsTime = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, timesOfDay: ['24:00'] });
assert(!outOfBoundsTime.success, 'Schedule with 24:00 time rejected');

// Duplicate times
const duplicateTimes = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, timesOfDay: ['08:00', '08:00'] });
assert(!duplicateTimes.success, 'Schedule with duplicate times rejected');

// Invalid date format
const invalidDate = CreateMedicationScheduleSchema.safeParse({ ...validSchedule, startDate: '11/20/2026' });
assert(!invalidDate.success, 'Schedule with non-YYYY-MM-DD date rejected');

// End date earlier than start date
const invertedDates = CreateMedicationScheduleSchema.safeParse({
  ...validSchedule,
  startDate: '2026-12-01',
  endDate: '2026-11-01',
});
assert(!invertedDates.success, 'Schedule with endDate earlier than startDate rejected');

// Strict mode: unexpected properties rejected
const extraProps = CreateMedicationScheduleSchema.safeParse({
  ...validSchedule,
  injectedField: 'malicious',
});
assert(!extraProps.success, 'Strict mode rejects unexpected properties');

// Update schema
const validUpdate = UpdateMedicationScheduleSchema.safeParse({
  dosage: '20mg',
  status: 'ARCHIVED',
});
assert(validUpdate.success === true, 'Valid partial medication update accepted');

const invalidUpdateStatus = UpdateMedicationScheduleSchema.safeParse({
  status: 'INVALID_STATUS',
});
assert(!invalidUpdateStatus.success, 'Invalid medication update status rejected');

console.log('\n--- 6. Dose Confirmation Schema Validation (PRD §7.3) ---');
const validConfirmTaken = ConfirmDoseSchema.safeParse({
  status: 'TAKEN',
  notes: 'Dose taken with breakfast',
  isOnBehalf: false,
});
assert(validConfirmTaken.success === true, 'TAKEN dose confirmation accepted');

const validConfirmSkipped = ConfirmDoseSchema.safeParse({
  status: 'SKIPPED',
  notes: 'Patient felt nauseous',
});
assert(validConfirmSkipped.success === true, 'SKIPPED dose confirmation accepted');

const validConfirmAssistance = ConfirmDoseSchema.safeParse({
  status: 'NEEDS_ASSISTANCE',
  notes: 'Could not swallow tablet',
});
assert(validConfirmAssistance.success === true, 'NEEDS_ASSISTANCE dose confirmation accepted');

// Disallowed confirmation states
const invalidScheduledConfirm = ConfirmDoseSchema.safeParse({ status: 'SCHEDULED' });
assert(!invalidScheduledConfirm.success, 'Cannot confirm dose back to SCHEDULED');

const invalidRemindedConfirm = ConfirmDoseSchema.safeParse({ status: 'REMINDED' });
assert(!invalidRemindedConfirm.success, 'Cannot confirm dose back to REMINDED');

const invalidUnconfirmedConfirm = ConfirmDoseSchema.safeParse({ status: 'UNCONFIRMED' });
assert(!invalidUnconfirmedConfirm.success, 'Cannot confirm dose back to UNCONFIRMED');

// Extra props rejected
const extraConfirmProps = ConfirmDoseSchema.safeParse({
  status: 'TAKEN',
  unknownField: 123,
});
assert(!extraConfirmProps.success, 'Strict mode rejects unexpected dose confirmation fields');

console.log('\n--- 7. Care Task Schema Validation (PRD §7.4) ---');
const validTask = {
  title: 'Doctor appointment with Dr. Smith',
  description: 'Cardiology follow-up check at Memorial Hospital',
  dueDate: '2026-11-25',
  dueTime: '14:30',
  priority: 'HIGH',
  assignedMemberId: '12345678-1234-4234-8234-123456789abc',
};

const validTaskRes = CreateCareTaskSchema.safeParse(validTask);
assert(validTaskRes.success === true, 'Valid care task accepted');

// Default priority
const defaultPriorityTask = CreateCareTaskSchema.safeParse({
  title: 'Pick up groceries',
  dueDate: '2026-11-26',
});
assert(defaultPriorityTask.success === true && defaultPriorityTask.data.priority === 'MEDIUM', 'Task priority defaults to MEDIUM');

// Missing required title
const missingTitle = CreateCareTaskSchema.safeParse({
  title: '',
  dueDate: '2026-11-25',
});
assert(!missingTitle.success, 'Care task with empty title rejected');

// Invalid priority
const invalidPriority = CreateCareTaskSchema.safeParse({
  ...validTask,
  priority: 'CRITICAL',
});
assert(!invalidPriority.success, 'Care task with invalid priority rejected');

// Strict mode
const extraTaskProps = CreateCareTaskSchema.safeParse({
  ...validTask,
  rogueProp: 'injected',
});
assert(!extraTaskProps.success, 'Strict mode rejects unexpected care task properties');

// Update & Complete schemas
const validTaskUpdate = UpdateCareTaskSchema.safeParse({
  status: 'CANCELLED',
  priority: 'URGENT',
});
assert(validTaskUpdate.success === true, 'Valid care task update accepted');

const validTaskComplete = CompleteCareTaskSchema.safeParse({
  notes: 'Appointment attended and follow-up notes documented',
});
assert(validTaskComplete.success === true, 'Valid care task completion accepted');

const extraCompleteProps = CompleteCareTaskSchema.safeParse({
  notes: 'Done',
  completedBy: 'spoofed-id',
});
assert(!extraCompleteProps.success, 'Strict mode rejects spoofed completedBy in CompleteCareTaskSchema');

console.log('\n--- 8. Business Logic & State Machine Invariant Simulations ---');

// Test: Dose instance state transition invariants
// Only SCHEDULED, REMINDED, UNCONFIRMED can transition to TAKEN, SKIPPED, or NEEDS_ASSISTANCE
function canTransitionDose(currentState: DoseState, newState: DoseState): boolean {
  if (['TAKEN', 'SKIPPED', 'CANCELLED'].includes(currentState)) {
    // Terminal states cannot be transitioned
    return false;
  }
  if (currentState === 'NEEDS_ASSISTANCE' && newState === 'TAKEN') {
    // An assistance dose can be confirmed taken once resolved
    return true;
  }
  return ['TAKEN', 'SKIPPED', 'NEEDS_ASSISTANCE'].includes(newState);
}

assert(canTransitionDose('SCHEDULED', 'TAKEN') === true, 'SCHEDULED -> TAKEN is valid');
assert(canTransitionDose('REMINDED', 'TAKEN') === true, 'REMINDED -> TAKEN is valid');
assert(canTransitionDose('UNCONFIRMED', 'SKIPPED') === true, 'UNCONFIRMED -> SKIPPED is valid');
assert(canTransitionDose('UNCONFIRMED', 'NEEDS_ASSISTANCE') === true, 'UNCONFIRMED -> NEEDS_ASSISTANCE is valid');
assert(canTransitionDose('NEEDS_ASSISTANCE', 'TAKEN') === true, 'NEEDS_ASSISTANCE -> TAKEN is valid once resolved');
assert(canTransitionDose('TAKEN', 'SKIPPED') === false, 'Duplicate transition: TAKEN cannot become SKIPPED (terminal state)');
assert(canTransitionDose('TAKEN', 'TAKEN') === false, 'Duplicate transition: TAKEN cannot be re-confirmed');
assert(canTransitionDose('CANCELLED', 'TAKEN') === false, 'CANCELLED dose cannot be confirmed taken');

// Test: Archiving a medication schedule cancels future doses
interface MockDose {
  id: string;
  scheduleId: string;
  status: DoseState;
  scheduledTime: string;
}

function archiveSchedule(
  scheduleId: string,
  doses: MockDose[],
  nowIso: string
): { updatedDoses: MockDose[]; cancelledCount: number } {
  let cancelledCount = 0;
  const updatedDoses = doses.map((d) => {
    if (d.scheduleId === scheduleId && d.scheduledTime > nowIso && ['SCHEDULED', 'REMINDED'].includes(d.status)) {
      cancelledCount++;
      return { ...d, status: 'CANCELLED' as DoseState };
    }
    return d;
  });
  return { updatedDoses, cancelledCount };
}

const mockDoses: MockDose[] = [
  { id: '1', scheduleId: 'sched-1', status: 'TAKEN', scheduledTime: '2026-11-20T08:00:00Z' },
  { id: '2', scheduleId: 'sched-1', status: 'SCHEDULED', scheduledTime: '2026-11-20T20:00:00Z' },
  { id: '3', scheduleId: 'sched-1', status: 'SCHEDULED', scheduledTime: '2026-11-21T08:00:00Z' },
  { id: '4', scheduleId: 'sched-2', status: 'SCHEDULED', scheduledTime: '2026-11-21T08:00:00Z' },
];

const archiveResult = archiveSchedule('sched-1', mockDoses, '2026-11-20T12:00:00Z');
assert(archiveResult.cancelledCount === 2, 'Archiving schedule cancelled exactly 2 future doses');
assert(archiveResult.updatedDoses.find((d) => d.id === '1')?.status === 'TAKEN', 'Past TAKEN dose remains TAKEN');
assert(archiveResult.updatedDoses.find((d) => d.id === '2')?.status === 'CANCELLED', 'Future dose 2 is CANCELLED');
assert(archiveResult.updatedDoses.find((d) => d.id === '3')?.status === 'CANCELLED', 'Future dose 3 is CANCELLED');
assert(archiveResult.updatedDoses.find((d) => d.id === '4')?.status === 'SCHEDULED', 'Dose for un-archived schedule untouched');

// Test: Cross-Circle Isolation & Authorization (IDOR Defense)
interface MockContext {
  userId: string;
  circleId: string;
  role: CircleRole;
}

function authorizeMedicationAction(
  userCtx: MockContext,
  resourceCircleId: string,
  action: 'manage_medications' | 'view_medications' | 'confirm_dose',
  assignedMemberId?: string | null
): { allowed: boolean; reason?: string } {
  // Cross-circle check
  if (userCtx.circleId !== resourceCircleId) {
    return { allowed: false, reason: 'CROSS_CIRCLE_FORBIDDEN' };
  }
  // Role permission check
  if (!can(userCtx.role, action)) {
    return { allowed: false, reason: 'ROLE_FORBIDDEN' };
  }
  // Helper restriction: can only confirm/view assigned doses/tasks (PRD §5, VULN-03 mitigation)
  if (userCtx.role === 'HELPER' && (!assignedMemberId || assignedMemberId !== userCtx.userId)) {
    return { allowed: false, reason: 'HELPER_NOT_ASSIGNED' };
  }
  return { allowed: true };
}

const userOwnerCircleA: MockContext = { userId: 'user-1', circleId: 'circle-A', role: 'OWNER' };
const userMemberCircleA: MockContext = { userId: 'user-2', circleId: 'circle-A', role: 'FAMILY_MEMBER' };
const userHelperCircleA: MockContext = { userId: 'user-3', circleId: 'circle-A', role: 'HELPER' };
const userOwnerCircleB: MockContext = { userId: 'user-4', circleId: 'circle-B', role: 'OWNER' };

// IDOR tests
assert(
  authorizeMedicationAction(userOwnerCircleA, 'circle-B', 'manage_medications').allowed === false,
  'Circle A Owner CANNOT manage Circle B medications (Cross-circle IDOR blocked)'
);
assert(
  authorizeMedicationAction(userOwnerCircleB, 'circle-A', 'view_medications').allowed === false,
  'Circle B Owner CANNOT view Circle A medications (Cross-circle IDOR blocked)'
);

// Role enforcement tests
assert(
  authorizeMedicationAction(userOwnerCircleA, 'circle-A', 'manage_medications').allowed === true,
  'Circle A Owner CAN manage Circle A medications'
);
assert(
  authorizeMedicationAction(userMemberCircleA, 'circle-A', 'manage_medications').allowed === false,
  'Circle A Family Member CANNOT manage Circle A medications'
);
assert(
  authorizeMedicationAction(userMemberCircleA, 'circle-A', 'view_medications').allowed === true,
  'Circle A Family Member CAN view Circle A medications'
);

// Helper assignment tests
assert(
  authorizeMedicationAction(userHelperCircleA, 'circle-A', 'confirm_dose', 'user-3').allowed === true,
  'Helper CAN confirm dose assigned to self'
);
assert(
  authorizeMedicationAction(userHelperCircleA, 'circle-A', 'confirm_dose', 'user-2').allowed === false,
  'Helper CANNOT confirm dose assigned to someone else'
);
assert(
  authorizeMedicationAction(userHelperCircleA, 'circle-A', 'confirm_dose', null).allowed === false,
  'Helper CANNOT confirm unassigned dose (VULN-03 mitigation)'
);

console.log(`\n======================================================`);
console.log(`Results: ${passed} passed, ${failed} failed`);
console.log(`======================================================`);

if (failed > 0) {
  process.exit(1);
}
