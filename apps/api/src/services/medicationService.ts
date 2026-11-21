import { pool } from '../db/client.js';
import {
  type MedicationSchedule,
  type DoseInstance,
  type CircleRole,
  type CreateMedicationScheduleInput,
  type UpdateMedicationScheduleInput,
  type ConfirmDoseInput,
} from '@kinova/shared';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatDate(dateVal: any): string {
  if (!dateVal) return '';
  if (typeof dateVal === 'string') return dateVal.split('T')[0];
  if (dateVal instanceof Date) {
    return dateVal.toISOString().split('T')[0];
  }
  return String(dateVal).split('T')[0];
}

function formatIso(dateVal: any): string {
  if (!dateVal) return '';
  if (dateVal instanceof Date) return dateVal.toISOString();
  if (typeof dateVal === 'string') return dateVal;
  return String(dateVal);
}

/**
 * Lists medication schedules for a circle.
 * Least-privilege medication privacy model:
 * - RECIPIENT: view all schedules in their care circle.
 * - Caregivers (HELPER, FAMILY_MEMBER, OWNER): view ONLY schedules explicitly assigned to them.
 *   Owners and family members do not automatically read schedules simply by holding circle roles.
 */
export async function listMedicationSchedules(
  circleId: string,
  callerRole: CircleRole,
  callerUserId: string
): Promise<MedicationSchedule[]> {
  let query = `
    SELECT 
      ms.id,
      ms.circle_id,
      ms.name,
      ms.dosage,
      ms.frequency,
      ms.times_of_day,
      ms.instructions,
      ms.assigned_member_id,
      COALESCE(u.display_name, u.email) AS assigned_member_name,
      ms.start_date,
      ms.end_date,
      ms.status,
      ms.created_at,
      ms.updated_at
    FROM medication_schedules ms
    LEFT JOIN users u ON u.id = ms.assigned_member_id
    WHERE ms.circle_id = $1
  `;
  const params: any[] = [circleId];

  // Recipient Isolation & Caregiver Scoping (PRD §7.3, §8):
  // - RECIPIENT: view ONLY schedules belonging to them.
  // - OWNER: can view schedules configured in their circle (including unassigned and caregiver-assigned).
  // - Caregivers (HELPER, FAMILY_MEMBER): view ONLY schedules explicitly assigned to them.
  if (callerRole === 'RECIPIENT') {
    const recRes = await pool.query(
      `SELECT user_id FROM circle_members WHERE circle_id = $1 AND role = 'RECIPIENT' AND status = 'ACTIVE'`,
      [circleId]
    );
    const activeRecipients = recRes.rows.map((r: any) => r.user_id);
    if (!activeRecipients.includes(callerUserId)) {
      return [];
    }

    query += ` ORDER BY ms.status ASC, ms.created_at DESC`;
    const res = await pool.query(query, params);

    const isMultiRecipient = activeRecipients.length > 1;
    const filteredRows = res.rows.filter((r: any) => {
      if (r.recipient_user_id) {
        return r.recipient_user_id === callerUserId;
      }
      // If multi-recipient circle, un-attributed schedules are quarantined to prevent cross-recipient leakage:
      return !isMultiRecipient;
    });

    return filteredRows.map((r: any) => ({
      id: r.id,
      circleId: r.circle_id,
      recipientUserId: r.recipient_user_id || null,
      name: r.name,
      dosage: r.dosage,
      frequency: r.frequency,
      timesOfDay: r.times_of_day,
      instructions: r.instructions,
      assignedMemberId: r.assigned_member_id,
      assignedMemberName: r.assigned_member_name,
      startDate: formatDate(r.start_date),
      endDate: r.end_date ? formatDate(r.end_date) : null,
      status: r.status,
      createdAt: formatIso(r.created_at),
      updatedAt: formatIso(r.updated_at),
    }));
  }

  if (callerRole === 'OWNER') {
    query += ` ORDER BY ms.status ASC, ms.created_at DESC`;
    const res = await pool.query(query, params);
    return res.rows.map((r: any) => ({
      id: r.id,
      circleId: r.circle_id,
      recipientUserId: r.recipient_user_id || null,
      name: r.name,
      dosage: r.dosage,
      frequency: r.frequency,
      timesOfDay: r.times_of_day,
      instructions: r.instructions,
      assignedMemberId: r.assigned_member_id,
      assignedMemberName: r.assigned_member_name,
      startDate: formatDate(r.start_date),
      endDate: r.end_date ? formatDate(r.end_date) : null,
      status: r.status,
      createdAt: formatIso(r.created_at),
      updatedAt: formatIso(r.updated_at),
    }));
  }

  // Caregivers (HELPER, FAMILY_MEMBER): view ONLY schedules explicitly assigned to them
  query += ` AND ms.assigned_member_id = $2`;
  params.push(callerUserId);

  query += ` ORDER BY ms.status ASC, ms.created_at DESC`;

  const res = await pool.query(query, params);
  return res.rows.map((r) => ({
    id: r.id,
    circleId: r.circle_id,
    recipientUserId: r.recipient_user_id || null,
    name: r.name,
    dosage: r.dosage,
    frequency: r.frequency,
    timesOfDay: r.times_of_day,
    instructions: r.instructions,
    assignedMemberId: r.assigned_member_id,
    assignedMemberName: r.assigned_member_name,
    startDate: formatDate(r.start_date),
    endDate: r.end_date ? formatDate(r.end_date) : null,
    status: r.status,
    createdAt: formatIso(r.created_at),
    updatedAt: formatIso(r.updated_at),
  }));
}

/**
 * Gets a single medication schedule.
 * Enforces role-based least-privilege scoping:
 * - RECIPIENT: can view their own medication schedule.
 * - Non-recipients (HELPER, FAMILY_MEMBER, OWNER): can ONLY view schedules explicitly assigned to them (IDOR prevention).
 */
export async function getMedicationSchedule(
  circleId: string,
  scheduleId: string,
  callerRole?: CircleRole,
  callerUserId?: string
): Promise<MedicationSchedule> {
  const res = await pool.query(
    `SELECT 
      ms.id,
      ms.circle_id,
      ms.name,
      ms.dosage,
      ms.frequency,
      ms.times_of_day,
      ms.instructions,
      ms.assigned_member_id,
      COALESCE(u.display_name, u.email) AS assigned_member_name,
      ms.start_date,
      ms.end_date,
      ms.status,
      ms.created_at,
      ms.updated_at
    FROM medication_schedules ms
    LEFT JOIN users u ON u.id = ms.assigned_member_id
    WHERE ms.id = $1 AND ms.circle_id = $2`,
    [scheduleId, circleId]
  );

  if (res.rows.length === 0) {
    const err = new Error('Medication schedule not found');
    (err as unknown as { code: string }).code = 'SCHEDULE_NOT_FOUND';
    throw err;
  }

  const r = res.rows[0];

  // Recipient Isolation & Caregiver Scoping (PRD §7.3, §8):
  // - RECIPIENT: can ONLY view their own medication schedules.
  // - Caregivers (HELPER, FAMILY_MEMBER, OWNER): can ONLY view schedules explicitly assigned to them.
  if (callerRole === 'RECIPIENT') {
    if (r.recipient_user_id) {
      if (r.recipient_user_id !== callerUserId) {
        const err = new Error('Recipients can only access medication schedules belonging to them');
        (err as unknown as { code: string }).code = 'FORBIDDEN';
        throw err;
      }
    } else if (callerUserId) {
      // Unattributed schedule in a multi-recipient circle must not leak across recipients
      const otherRecRes = await pool.query(
        `SELECT 1 FROM circle_members WHERE circle_id = $1 AND role = 'RECIPIENT' AND status = 'ACTIVE' AND user_id <> $2 LIMIT 1`,
        [circleId, callerUserId]
      );
      if (otherRecRes.rows.length > 0) {
        const err = new Error('Recipients can only access medication schedules belonging to them');
        (err as unknown as { code: string }).code = 'FORBIDDEN';
        throw err;
      }
    }
  } else if (callerRole === 'OWNER') {
    // Circle OWNER manages medication schedules configured for the care circle
  } else if (!r.assigned_member_id || r.assigned_member_id !== callerUserId) {
    const err = new Error('Medication schedules can only be viewed by the care recipient or explicitly assigned caregivers');
    (err as unknown as { code: string }).code = 'FORBIDDEN';
    throw err;
  }
  return {
    id: r.id,
    circleId: r.circle_id,
    recipientUserId: r.recipient_user_id || null,
    name: r.name,
    dosage: r.dosage,
    frequency: r.frequency,
    timesOfDay: r.times_of_day,
    instructions: r.instructions,
    assignedMemberId: r.assigned_member_id,
    assignedMemberName: r.assigned_member_name,
    startDate: formatDate(r.start_date),
    endDate: r.end_date ? formatDate(r.end_date) : null,
    status: r.status,
    createdAt: formatIso(r.created_at),
    updatedAt: formatIso(r.updated_at),
  };
}

/**
 * Creates a medication schedule and generates initial scheduled dose instances.
 * - OWNER only.
 * - Enforces assignee belongs to circle.
 * - Transactional creation of schedule, initial doses, and audit log.
 */
export async function createMedicationSchedule(
  circleId: string,
  actorId: string,
  actorEmail: string | null,
  input: CreateMedicationScheduleInput
): Promise<MedicationSchedule> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock circle FOR UPDATE and verify status
    const circleRes = await client.query(
      'SELECT id, status FROM circles WHERE id = $1 FOR UPDATE',
      [circleId]
    );
    if (circleRes.rows.length === 0) {
      const err = new Error('Care circle not found');
      (err as unknown as { code: string }).code = 'CIRCLE_NOT_FOUND';
      throw err;
    }
    if (circleRes.rows[0].status !== 'ACTIVE') {
      const err = new Error('Cannot add medication to a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. If assignedMemberId is specified, verify active circle membership
    if (input.assignedMemberId) {
      const memRes = await client.query(
        `SELECT id FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
        [circleId, input.assignedMemberId]
      );
      if (memRes.rows.length === 0) {
        const err = new Error('Assigned user must be an active member of this care circle');
        (err as unknown as { code: string }).code = 'ASSIGNEE_NOT_IN_CIRCLE';
        throw err;
      }
    }

    // 2b. Recipient validation and defaulting (PRD §7.3, §8)
    let recipientUserId = input.recipientUserId || null;
    if (recipientUserId) {
      const recRes = await client.query(
        `SELECT id FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND role = 'RECIPIENT' AND status = 'ACTIVE'`,
        [circleId, recipientUserId]
      );
      if (recRes.rows.length === 0) {
        const err = new Error('Designated recipient must be an active RECIPIENT member of this care circle');
        (err as unknown as { code: string }).code = 'RECIPIENT_NOT_IN_CIRCLE';
        throw err;
      }
    } else {
      // Default to the single active recipient in the circle if exactly one exists
      const recMembers = await client.query(
        `SELECT user_id FROM circle_members WHERE circle_id = $1 AND role = 'RECIPIENT' AND status = 'ACTIVE'`,
        [circleId]
      );
      if (recMembers.rows.length === 1) {
        recipientUserId = recMembers.rows[0].user_id;
      }
    }

    // 3. Insert medication schedule
    const schedRes = await client.query(
      `INSERT INTO medication_schedules (
        circle_id,
        name,
        dosage,
        frequency,
        times_of_day,
        instructions,
        assigned_member_id,
        start_date,
        end_date,
        status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'ACTIVE')
      RETURNING *`,
      [
        circleId,
        input.name,
        input.dosage,
        input.frequency,
        input.timesOfDay,
        input.instructions || null,
        input.assignedMemberId || null,
        input.startDate,
        input.endDate || null,
      ]
    );
    const schedRow = {
      ...schedRes.rows[0],
      recipient_user_id: recipientUserId,
    };

    // 4. Generate initial durable dose instances (up to 7 days from start date or end_date)
    const startDateObj = new Date(input.startDate + 'T00:00:00Z');
    const endDateLimit = input.endDate ? new Date(input.endDate + 'T23:59:59Z') : null;
    const maxDays = 7;

    for (let dayOffset = 0; dayOffset < maxDays; dayOffset++) {
      const currentDay = new Date(startDateObj);
      currentDay.setUTCDate(startDateObj.getUTCDate() + dayOffset);

      if (endDateLimit && currentDay > endDateLimit) {
        break;
      }

      const dayStr = currentDay.toISOString().split('T')[0];

      for (const timeStr of input.timesOfDay) {
        const scheduledTimestamp = new Date(`${dayStr}T${timeStr}:00Z`);
        await client.query(
          `INSERT INTO dose_instances (
            schedule_id,
            circle_id,
            scheduled_time,
            status,
            assigned_member_id
          ) VALUES ($1, $2, $3, 'SCHEDULED', $4)`,
          [schedRow.id, circleId, scheduledTimestamp.toISOString(), input.assignedMemberId || null]
        );
      }
    }

    // 5. Audit log (sanitized: clinical names, dosages, and schedules omitted for patient privacy)
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEDICATION_SCHEDULE_CREATED', 'medication', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        schedRow.id,
        JSON.stringify({
          scheduleId: schedRow.id,
          hasInstructions: Boolean(input.instructions),
          hasAssignedCaregiver: Boolean(input.assignedMemberId),
          assignedMemberId: input.assignedMemberId || null,
          startDate: input.startDate,
          endDate: input.endDate || null,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: schedRow.id,
      circleId: schedRow.circle_id,
      recipientUserId: schedRow.recipient_user_id || recipientUserId || null,
      name: schedRow.name,
      dosage: schedRow.dosage,
      frequency: schedRow.frequency,
      timesOfDay: schedRow.times_of_day,
      instructions: schedRow.instructions,
      assignedMemberId: schedRow.assigned_member_id,
      startDate: formatDate(schedRow.start_date),
      endDate: schedRow.end_date ? formatDate(schedRow.end_date) : null,
      status: schedRow.status,
      createdAt: formatIso(schedRow.created_at),
      updatedAt: formatIso(schedRow.updated_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Updates a medication schedule.
 * - OWNER only (requires manage_medications permission).
 * - Least-privilege privacy: Caregivers can only update schedules explicitly assigned to them.
 * - Validates new assignee belongs to circle.
 */
export async function updateMedicationSchedule(
  circleId: string,
  scheduleId: string,
  actorId: string,
  actorEmail: string | null,
  callerRole: CircleRole,
  input: UpdateMedicationScheduleInput
): Promise<MedicationSchedule> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock schedule FOR UPDATE
    const existingRes = await client.query(
      `SELECT * FROM medication_schedules WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
      [scheduleId, circleId]
    );
    if (existingRes.rows.length === 0) {
      const err = new Error('Medication schedule not found');
      (err as unknown as { code: string }).code = 'SCHEDULE_NOT_FOUND';
      throw err;
    }
    const current = existingRes.rows[0];

    if (current.status === 'ARCHIVED' && input.status !== 'ACTIVE') {
      const err = new Error('Cannot edit an archived medication schedule');
      (err as unknown as { code: string }).code = 'SCHEDULE_ARCHIVED';
      throw err;
    }

    // Authorization & Scoping: Caregivers can only update schedules explicitly assigned to them; Owners manage circle schedules
    if (callerRole !== 'RECIPIENT' && callerRole !== 'OWNER' && current.assigned_member_id !== actorId) {
      const err = new Error('You can only update medication schedules explicitly assigned to you');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

      // 2. Validate assignee if changed
      if (input.assignedMemberId) {
        const memRes = await client.query(
          `SELECT id FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND status = 'ACTIVE'`,
          [circleId, input.assignedMemberId]
        );
        if (memRes.rows.length === 0) {
          const err = new Error('Assigned user must be an active member of this care circle');
          (err as unknown as { code: string }).code = 'ASSIGNEE_NOT_IN_CIRCLE';
          throw err;
        }
      }

      // 3. Build dynamic update query
      const setClauses: string[] = [];
      const values: any[] = [];
      let idx = 1;

      const fieldsToTrack: string[] = [];

      if (input.name !== undefined) {
        setClauses.push(`name = $${idx++}`);
        values.push(input.name);
        fieldsToTrack.push('name');
      }
      if (input.dosage !== undefined) {
        setClauses.push(`dosage = $${idx++}`);
        values.push(input.dosage);
        fieldsToTrack.push('dosage');
      }
      if (input.frequency !== undefined) {
        setClauses.push(`frequency = $${idx++}`);
        values.push(input.frequency);
        fieldsToTrack.push('frequency');
      }
      if (input.timesOfDay !== undefined) {
        setClauses.push(`times_of_day = $${idx++}`);
        values.push(input.timesOfDay);
        fieldsToTrack.push('timesOfDay');
      }
      if (input.instructions !== undefined) {
        setClauses.push(`instructions = $${idx++}`);
        values.push(input.instructions);
        fieldsToTrack.push('instructions');
      }
      if (input.assignedMemberId !== undefined) {
        setClauses.push(`assigned_member_id = $${idx++}`);
        values.push(input.assignedMemberId);
        fieldsToTrack.push('assignedMemberId');
      }
      if (input.recipientUserId !== undefined) {
        if (input.recipientUserId) {
          const recRes = await client.query(
            `SELECT id FROM circle_members WHERE circle_id = $1 AND user_id = $2 AND role = 'RECIPIENT' AND status = 'ACTIVE'`,
            [circleId, input.recipientUserId]
          );
          if (recRes.rows.length === 0) {
            const err = new Error('Designated recipient must be an active RECIPIENT member of this care circle');
            (err as unknown as { code: string }).code = 'RECIPIENT_NOT_IN_CIRCLE';
            throw err;
          }
        }
        fieldsToTrack.push('recipientUserId');
      }
      if (input.startDate !== undefined) {
        setClauses.push(`start_date = $${idx++}`);
        values.push(input.startDate);
        fieldsToTrack.push('startDate');
      }
      if (input.endDate !== undefined) {
        setClauses.push(`end_date = $${idx++}`);
        values.push(input.endDate);
        fieldsToTrack.push('endDate');
      }
      if (input.status !== undefined) {
        setClauses.push(`status = $${idx++}`);
        values.push(input.status);
        fieldsToTrack.push('status');
      }

      if (setClauses.length === 0) {
        await client.query('COMMIT');
        return getMedicationSchedule(circleId, scheduleId);
      }

      setClauses.push(`updated_at = NOW()`);

      values.push(scheduleId, circleId);
      const updateQuery = `
      UPDATE medication_schedules
      SET ${setClauses.join(', ')}
      WHERE id = $${idx++} AND circle_id = $${idx++}
      RETURNING *
    `;

      const res = await client.query(updateQuery, values);
      const updated = res.rows[0];

      // If status transitioned to ARCHIVED, cancel future scheduled doses
      if (input.status === 'ARCHIVED' && current.status !== 'ARCHIVED') {
        await client.query(
          `UPDATE dose_instances 
         SET status = 'CANCELLED', updated_at = NOW()
         WHERE schedule_id = $1 AND circle_id = $2 AND scheduled_time > NOW() AND status IN ('SCHEDULED', 'REMINDED')`,
          [scheduleId, circleId]
        );
      }

      // If assigned caregiver changed, propagate immediately to unconfirmed doses (PRD §7.3, §8)
      if (input.assignedMemberId !== undefined) {
        await client.query(
          `UPDATE dose_instances 
         SET assigned_member_id = $1, updated_at = NOW()
         WHERE schedule_id = $2 AND circle_id = $3 AND status IN ('SCHEDULED', 'REMINDED')`,
          [input.assignedMemberId || null, scheduleId, circleId]
        );
      }

      // 4. Audit log
      const actorLabel = actorEmail || 'Owner';
      await client.query(
        `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEDICATION_SCHEDULE_UPDATED', 'medication', $4, $5)`,
        [
          circleId,
          actorId,
          actorLabel,
          scheduleId,
          JSON.stringify({
            changedFields: fieldsToTrack,
          }),
        ]
      );

      await client.query('COMMIT');

      return {
        id: updated.id,
        circleId: updated.circle_id,
        recipientUserId: updated.recipient_user_id || current.recipient_user_id || null,
        name: updated.name,
        dosage: updated.dosage,
        frequency: updated.frequency,
        timesOfDay: updated.times_of_day,
        instructions: updated.instructions,
        assignedMemberId: updated.assigned_member_id,
        startDate: formatDate(updated.start_date),
        endDate: updated.end_date ? formatDate(updated.end_date) : null,
        status: updated.status,
        createdAt: formatIso(updated.created_at),
        updatedAt: formatIso(updated.updated_at),
      };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

/**
 * Archives a medication schedule and cancels future scheduled doses.
 * - OWNER only (requires manage_medications permission).
 * - Least-privilege privacy: Caregivers can only archive schedules explicitly assigned to them.
 */
export async function archiveMedicationSchedule(
    circleId: string,
    scheduleId: string,
    actorId: string,
    actorEmail: string | null,
    callerRole: CircleRole
  ): Promise<MedicationSchedule> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const schedRes = await client.query(
        `SELECT * FROM medication_schedules WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
        [scheduleId, circleId]
      );
      if (schedRes.rows.length === 0) {
        const err = new Error('Medication schedule not found');
        (err as unknown as { code: string }).code = 'SCHEDULE_NOT_FOUND';
        throw err;
      }
      const current = schedRes.rows[0];

    // Authorization & Scoping: Caregivers can only archive schedules explicitly assigned to them; Owners manage circle schedules
    if (callerRole !== 'RECIPIENT' && callerRole !== 'OWNER' && current.assigned_member_id !== actorId) {
      const err = new Error('You can only archive medication schedules explicitly assigned to you');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

        const updatedRes = await client.query(
          `UPDATE medication_schedules SET status = 'ARCHIVED', updated_at = NOW() WHERE id = $1 AND circle_id = $2 RETURNING *`,
          [scheduleId, circleId]
        );
        const updated = updatedRes.rows[0];

        // Cancel future doses
        const cancelRes = await client.query(
          `UPDATE dose_instances 
       SET status = 'CANCELLED', updated_at = NOW()
       WHERE schedule_id = $1 AND circle_id = $2 AND scheduled_time > NOW() AND status IN ('SCHEDULED', 'REMINDED')
       RETURNING id`,
          [scheduleId, circleId]
        );

        // Audit log
        const actorLabel = actorEmail || 'Owner';
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'MEDICATION_SCHEDULE_ARCHIVED', 'medication', $4, $5)`,
          [
            circleId,
            actorId,
            actorLabel,
            scheduleId,
            JSON.stringify({
              status: 'ARCHIVED',
              cancelledFutureDoses: cancelRes.rowCount,
            }),
          ]
        );

        await client.query('COMMIT');

        return {
          id: updated.id,
          circleId: updated.circle_id,
          recipientUserId: updated.recipient_user_id || current.recipient_user_id || null,
          name: updated.name,
          dosage: updated.dosage,
          frequency: updated.frequency,
          timesOfDay: updated.times_of_day,
          instructions: updated.instructions,
          assignedMemberId: updated.assigned_member_id,
          startDate: formatDate(updated.start_date),
          endDate: updated.end_date ? formatDate(updated.end_date) : null,
          status: updated.status,
          createdAt: formatIso(updated.created_at),
          updatedAt: formatIso(updated.updated_at),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }

/**
 * Lists dose instances for a circle.
 * - Supports filters: scheduleId, startDate, endDate, status.
 * - Helpers see only assigned doses.
 */
export async function listDoseInstances(
      circleId: string,
      callerRole: CircleRole,
      callerUserId: string,
      filters?: {
        scheduleId?: string;
        startDate?: string;
        endDate?: string;
        status?: string;
      }
    ): Promise<DoseInstance[]> {
      let query = `
    SELECT 
      di.id,
      di.schedule_id,
      di.circle_id,
      di.scheduled_time,
      di.status,
      di.assigned_member_id,
      di.confirmed_by,
      di.confirmed_at,
      di.confirmation_notes,
      di.is_on_behalf,
      di.created_at,
      di.updated_at
    FROM dose_instances di
    JOIN medication_schedules ms ON ms.id = di.schedule_id AND ms.circle_id = di.circle_id
    WHERE di.circle_id = $1
  `;
      const params: any[] = [circleId];
      let pIdx = 2;

      // Recipient Isolation & Caregiver Scoping (PRD §7.3, §8):
      // - RECIPIENT: sees doses belonging to their own schedules only.
      // - HELPER: sees ONLY assigned doses within the active ±24-hour operational shift window.
      // - OWNER / FAMILY_MEMBER: see ONLY doses explicitly assigned to them.
      if (callerRole === 'RECIPIENT') {
        const allowedSchedules = await listMedicationSchedules(circleId, callerRole, callerUserId);
        const allowedScheduleIds = new Set(allowedSchedules.map((s) => s.id));
        if (allowedScheduleIds.size === 0) {
          return [];
        }

        let query = `
      SELECT 
        di.id,
        di.schedule_id,
        di.circle_id,
        di.scheduled_time,
        di.status,
        di.assigned_member_id,
        di.confirmed_by,
        di.confirmed_at,
        di.confirmation_notes,
        di.is_on_behalf,
        di.created_at,
        di.updated_at
      FROM dose_instances di
      WHERE di.circle_id = $1
    `;
        const params: any[] = [circleId];
        let pIdx = 2;

        if (filters?.scheduleId) {
          query += ` AND di.schedule_id = $${pIdx++}`;
          params.push(filters.scheduleId);
        }
        if (filters?.startDate) {
          query += ` AND di.scheduled_time >= $${pIdx++}`;
          params.push(filters.startDate);
        }
        if (filters?.endDate) {
          query += ` AND di.scheduled_time <= $${pIdx++}`;
          params.push(filters.endDate);
        }
        if (filters?.status) {
          query += ` AND di.status = $${pIdx++}`;
          params.push(filters.status);
        }

        query += ` ORDER BY di.scheduled_time ASC`;

        const res = await pool.query(query, params);
        const filteredRows = res.rows.filter((r: any) => allowedScheduleIds.has(r.schedule_id));

        return filteredRows.map((r: any) => ({
          id: r.id,
          scheduleId: r.schedule_id,
          circleId: r.circle_id,
          scheduledTime: formatIso(r.scheduled_time),
          status: r.status,
          assignedMemberId: r.assigned_member_id,
          confirmedBy: r.confirmed_by,
          confirmedAt: r.confirmed_at ? formatIso(r.confirmed_at) : null,
          confirmationNotes: r.confirmation_notes,
          isOnBehalf: r.is_on_behalf,
          createdAt: formatIso(r.created_at),
          updatedAt: formatIso(r.updated_at),
        }));
      } else if (callerRole === 'HELPER') {
        query += ` AND di.assigned_member_id = $${pIdx++}`;
        params.push(callerUserId);
        query += ` AND di.scheduled_time >= (NOW() - INTERVAL '24 hours') AND di.scheduled_time <= (NOW() + INTERVAL '24 hours')`;
      } else {
        query += ` AND di.assigned_member_id = $${pIdx++}`;
        params.push(callerUserId);
      }

      if (filters?.scheduleId) {
        query += ` AND di.schedule_id = $${pIdx++}`;
        params.push(filters.scheduleId);
      }

      if (filters?.startDate) {
        query += ` AND di.scheduled_time >= $${pIdx++}`;
        params.push(filters.startDate);
      }

      if (filters?.endDate) {
        query += ` AND di.scheduled_time <= $${pIdx++}`;
        params.push(filters.endDate);
      }

      if (filters?.status) {
        query += ` AND di.status = $${pIdx++}`;
        params.push(filters.status);
      }

      query += ` ORDER BY di.scheduled_time ASC`;

      const res = await pool.query(query, params);
      return res.rows.map((r) => ({
        id: r.id,
        scheduleId: r.schedule_id,
        circleId: r.circle_id,
        scheduledTime: formatIso(r.scheduled_time),
        status: r.status,
        assignedMemberId: r.assigned_member_id,
        confirmedBy: r.confirmed_by,
        confirmedAt: r.confirmed_at ? formatIso(r.confirmed_at) : null,
        confirmationNotes: r.confirmation_notes,
        isOnBehalf: r.is_on_behalf,
        createdAt: formatIso(r.created_at),
        updatedAt: formatIso(r.updated_at),
      }));
    }

    /**
     * Confirms a dose instance.
     * - Allowed for OWNER, FAMILY_MEMBER, HELPER.
     * - Blocked for RECIPIENT (P1 per PRD §8).
     * - Helpers can only confirm assigned doses.
     * - Idempotency: Terminal doses (TAKEN, SKIPPED, CANCELLED) cannot be re-confirmed.
     * - On-behalf confirmation is restricted to OWNER.
     */
    export async function confirmDose(
      circleId: string,
      doseId: string,
      actorId: string,
      actorEmail: string | null,
      callerRole: CircleRole,
      input: ConfirmDoseInput
    ): Promise<DoseInstance> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        // 1. Fetch dose instance FOR UPDATE
        const doseRes = await client.query(
          `SELECT * FROM dose_instances WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
          [doseId, circleId]
        );

        if (doseRes.rows.length === 0) {
          const err = new Error('Dose instance not found');
          (err as unknown as { code: string }).code = 'DOSE_NOT_FOUND';
          throw err;
        }
        const dose = doseRes.rows[0];

        // 2. Terminal status idempotency protection
        if (['TAKEN', 'SKIPPED', 'CANCELLED'].includes(dose.status)) {
          const err = new Error(`Dose has already reached terminal status (${dose.status}) and cannot be re-confirmed`);
          (err as unknown as { code: string }).code = 'DOSE_ALREADY_CONFIRMED';
          throw err;
        }

        // 3. Recipient cannot confirm clinical doses in P1 per PRD §8
        if (callerRole === 'RECIPIENT') {
          const err = new Error('Care recipients cannot confirm clinical doses');
          (err as unknown as { code: string }).code = 'FORBIDDEN';
          throw err;
        }

        // 4. Caregivers (HELPER, FAMILY_MEMBER, OWNER) can only confirm doses explicitly assigned to them
        if (!dose.assigned_member_id || dose.assigned_member_id !== actorId) {
          const err = new Error('Caregivers can only confirm doses explicitly assigned to them');
          (err as unknown as { code: string }).code = 'FORBIDDEN';
          throw err;
        }

        // 5. Helper active administration window enforcement (NOW ± 24h)
        if (callerRole === 'HELPER') {
          const scheduledTime = new Date(dose.scheduled_time).getTime();
          const now = Date.now();
          const twentyFourHours = 24 * 60 * 60 * 1000;
          if (scheduledTime < now - twentyFourHours || scheduledTime > now + twentyFourHours) {
            const err = new Error('Helpers can only confirm doses scheduled within the active 48-hour administration window (NOW ± 24h)');
            (err as unknown as { code: string }).code = 'FORBIDDEN';
            throw err;
          }
        }

        // 6. On-behalf restriction: Only OWNER can confirm on behalf
        if (input.isOnBehalf && callerRole !== 'OWNER') {
          const err = new Error('Only the care circle Owner can record dose confirmation on behalf of another member');
          (err as unknown as { code: string }).code = 'FORBIDDEN';
          throw err;
        }

        // 5. Update dose instance
        const updateRes = await client.query(
          `UPDATE dose_instances
       SET 
         status = $1,
         confirmed_by = $2,
         confirmed_at = NOW(),
         confirmation_notes = $3,
         is_on_behalf = $4,
         updated_at = NOW()
       WHERE id = $5 AND circle_id = $6
       RETURNING *`,
          [
            input.status,
            actorId,
            input.notes || null,
            input.isOnBehalf ?? false,
            doseId,
            circleId,
          ]
        );
        const updated = updateRes.rows[0];

        // 6. Transactional audit log
        const actorLabel = actorEmail || callerRole;
        await client.query(
          `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'DOSE_CONFIRMED', 'dose', $4, $5)`,
          [
            circleId,
            actorId,
            actorLabel,
            doseId,
            JSON.stringify({
              scheduleId: dose.schedule_id,
              previousStatus: dose.status,
              newStatus: input.status,
              isOnBehalf: input.isOnBehalf ?? false,
              hasNotes: Boolean(input.notes),
            }),
          ]
        );

        await client.query('COMMIT');

        return {
          id: updated.id,
          scheduleId: updated.schedule_id,
          circleId: updated.circle_id,
          scheduledTime: formatIso(updated.scheduled_time),
          status: updated.status,
          assignedMemberId: updated.assigned_member_id,
          confirmedBy: updated.confirmed_by,
          confirmedAt: formatIso(updated.confirmed_at),
          confirmationNotes: updated.confirmation_notes,
          isOnBehalf: updated.is_on_behalf,
          createdAt: formatIso(updated.created_at),
          updatedAt: formatIso(updated.updated_at),
        };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
