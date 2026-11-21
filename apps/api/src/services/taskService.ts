import { pool } from '../db/client.js';
import {
  type CareTask,
  type CircleRole,
  type CreateCareTaskInput,
  type UpdateCareTaskInput,
  type CompleteCareTaskInput,
} from '@kinova/shared';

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
 * Lists care tasks for a circle.
 * - Supports filters: status, priority, assignedMemberId.
 * - Scoping: Helper sees only assigned tasks.
 */
export async function listCareTasks(
  circleId: string,
  callerRole: CircleRole,
  callerUserId: string,
  filters?: {
    status?: string;
    priority?: string;
    assignedMemberId?: string;
  }
): Promise<CareTask[]> {
  let query = `
    SELECT 
      ct.id,
      ct.circle_id,
      ct.title,
      ct.description,
      ct.due_date,
      ct.due_time,
      ct.priority,
      ct.assigned_member_id,
      COALESCE(u.display_name, u.email) AS assigned_member_name,
      ct.status,
      ct.completed_by,
      ct.completed_at,
      ct.completion_notes,
      ct.created_at,
      ct.updated_at
    FROM care_tasks ct
    LEFT JOIN users u ON u.id = ct.assigned_member_id
    WHERE ct.circle_id = $1
  `;
  const params: any[] = [circleId];
  let pIdx = 2;

  if (callerRole === 'HELPER') {
    query += ` AND (ct.assigned_member_id = $${pIdx++} OR ct.assigned_member_id IS NULL)`;
    params.push(callerUserId);
  }

  if (filters?.status) {
    query += ` AND ct.status = $${pIdx++}`;
    params.push(filters.status);
  }

  if (filters?.priority) {
    query += ` AND ct.priority = $${pIdx++}`;
    params.push(filters.priority);
  }

  if (filters?.assignedMemberId) {
    query += ` AND ct.assigned_member_id = $${pIdx++}`;
    params.push(filters.assignedMemberId);
  }

  query += ` ORDER BY 
    CASE ct.status 
      WHEN 'PENDING' THEN 1 
      WHEN 'COMPLETED' THEN 2 
      WHEN 'CANCELLED' THEN 3 
      WHEN 'ARCHIVED' THEN 4 
      ELSE 5 
    END ASC,
    ct.due_date ASC,
    ct.created_at DESC`;

  const res = await pool.query(query, params);
  return res.rows.map((r) => ({
    id: r.id,
    circleId: r.circle_id,
    title: r.title,
    description: r.description,
    dueDate: formatDate(r.due_date),
    dueTime: r.due_time ? String(r.due_time).slice(0, 5) : null,
    priority: r.priority,
    assignedMemberId: r.assigned_member_id,
    assignedMemberName: r.assigned_member_name,
    status: r.status,
    completedBy: r.completed_by,
    completedAt: r.completed_at ? formatIso(r.completed_at) : null,
    completionNotes: r.completion_notes,
    createdAt: formatIso(r.created_at),
    updatedAt: formatIso(r.updated_at),
  }));
}

/**
 * Gets a single care task.
 */
export async function getCareTask(
  circleId: string,
  taskId: string
): Promise<CareTask> {
  const res = await pool.query(
    `SELECT 
      ct.id,
      ct.circle_id,
      ct.title,
      ct.description,
      ct.due_date,
      ct.due_time,
      ct.priority,
      ct.assigned_member_id,
      COALESCE(u.display_name, u.email) AS assigned_member_name,
      ct.status,
      ct.completed_by,
      ct.completed_at,
      ct.completion_notes,
      ct.created_at,
      ct.updated_at
    FROM care_tasks ct
    LEFT JOIN users u ON u.id = ct.assigned_member_id
    WHERE ct.id = $1 AND ct.circle_id = $2`,
    [taskId, circleId]
  );

  if (res.rows.length === 0) {
    const err = new Error('Care task not found');
    (err as unknown as { code: string }).code = 'TASK_NOT_FOUND';
    throw err;
  }

  const r = res.rows[0];
  return {
    id: r.id,
    circleId: r.circle_id,
    title: r.title,
    description: r.description,
    dueDate: formatDate(r.due_date),
    dueTime: r.due_time ? String(r.due_time).slice(0, 5) : null,
    priority: r.priority,
    assignedMemberId: r.assigned_member_id,
    assignedMemberName: r.assigned_member_name,
    status: r.status,
    completedBy: r.completed_by,
    completedAt: r.completed_at ? formatIso(r.completed_at) : null,
    completionNotes: r.completion_notes,
    createdAt: formatIso(r.created_at),
    updatedAt: formatIso(r.updated_at),
  };
}

/**
 * Creates a care task.
 * - OWNER only.
 * - Validates assignee belongs to active circle.
 */
export async function createCareTask(
  circleId: string,
  actorId: string,
  actorEmail: string | null,
  input: CreateCareTaskInput
): Promise<CareTask> {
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
      const err = new Error('Cannot add tasks to a closed care circle');
      (err as unknown as { code: string }).code = 'CIRCLE_CLOSED';
      throw err;
    }

    // 2. Validate assignee if specified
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

    // 3. Insert care task
    const taskRes = await client.query(
      `INSERT INTO care_tasks (
        circle_id,
        title,
        description,
        due_date,
        due_time,
        priority,
        assigned_member_id,
        status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')
      RETURNING *`,
      [
        circleId,
        input.title,
        input.description || null,
        input.dueDate,
        input.dueTime || null,
        input.priority || 'MEDIUM',
        input.assignedMemberId || null,
      ]
    );
    const taskRow = taskRes.rows[0];

    // 4. Audit log
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'TASK_CREATED', 'task', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        taskRow.id,
        JSON.stringify({
          title: input.title,
          priority: input.priority || 'MEDIUM',
          dueDate: input.dueDate,
          dueTime: input.dueTime || null,
          assignedMemberId: input.assignedMemberId || null,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: taskRow.id,
      circleId: taskRow.circle_id,
      title: taskRow.title,
      description: taskRow.description,
      dueDate: formatDate(taskRow.due_date),
      dueTime: taskRow.due_time ? String(taskRow.due_time).slice(0, 5) : null,
      priority: taskRow.priority,
      assignedMemberId: taskRow.assigned_member_id,
      status: taskRow.status,
      completedBy: null,
      completedAt: null,
      completionNotes: null,
      createdAt: formatIso(taskRow.created_at),
      updatedAt: formatIso(taskRow.updated_at),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Updates an existing care task.
 * - OWNER only.
 * - Validates new assignee belongs to circle.
 */
export async function updateCareTask(
  circleId: string,
  taskId: string,
  actorId: string,
  actorEmail: string | null,
  input: UpdateCareTaskInput
): Promise<CareTask> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Lock task FOR UPDATE
    const taskRes = await client.query(
      `SELECT * FROM care_tasks WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
      [taskId, circleId]
    );
    if (taskRes.rows.length === 0) {
      const err = new Error('Care task not found');
      (err as unknown as { code: string }).code = 'TASK_NOT_FOUND';
      throw err;
    }
    const current = taskRes.rows[0];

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

    if (input.title !== undefined) {
      setClauses.push(`title = $${idx++}`);
      values.push(input.title);
      fieldsToTrack.push('title');
    }
    if (input.description !== undefined) {
      setClauses.push(`description = $${idx++}`);
      values.push(input.description);
      fieldsToTrack.push('description');
    }
    if (input.dueDate !== undefined) {
      setClauses.push(`due_date = $${idx++}`);
      values.push(input.dueDate);
      fieldsToTrack.push('dueDate');
    }
    if (input.dueTime !== undefined) {
      setClauses.push(`due_time = $${idx++}`);
      values.push(input.dueTime);
      fieldsToTrack.push('dueTime');
    }
    if (input.priority !== undefined) {
      setClauses.push(`priority = $${idx++}`);
      values.push(input.priority);
      fieldsToTrack.push('priority');
    }
    if (input.assignedMemberId !== undefined) {
      setClauses.push(`assigned_member_id = $${idx++}`);
      values.push(input.assignedMemberId);
      fieldsToTrack.push('assignedMemberId');
    }
    if (input.status !== undefined) {
      setClauses.push(`status = $${idx++}`);
      values.push(input.status);
      fieldsToTrack.push('status');
    }

    if (setClauses.length === 0) {
      await client.query('COMMIT');
      return getCareTask(circleId, taskId);
    }

    setClauses.push(`updated_at = NOW()`);
    values.push(taskId, circleId);

    const updateQuery = `
      UPDATE care_tasks
      SET ${setClauses.join(', ')}
      WHERE id = $${idx++} AND circle_id = $${idx++}
      RETURNING *
    `;

    const res = await client.query(updateQuery, values);
    const updated = res.rows[0];

    // 4. Audit log
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'TASK_UPDATED', 'task', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        taskId,
        JSON.stringify({
          changedFields: fieldsToTrack,
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updated.id,
      circleId: updated.circle_id,
      title: updated.title,
      description: updated.description,
      dueDate: formatDate(updated.due_date),
      dueTime: updated.due_time ? String(updated.due_time).slice(0, 5) : null,
      priority: updated.priority,
      assignedMemberId: updated.assigned_member_id,
      status: updated.status,
      completedBy: updated.completed_by,
      completedAt: updated.completed_at ? formatIso(updated.completed_at) : null,
      completionNotes: updated.completion_notes,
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
 * Marks a task as COMPLETED.
 * - Allowed for OWNER, FAMILY_MEMBER, HELPER, RECIPIENT.
 * - Helpers can only complete tasks assigned to them.
 * - Idempotency: Already completed task returns 409 TASK_ALREADY_COMPLETED.
 */
export async function completeCareTask(
  circleId: string,
  taskId: string,
  actorId: string,
  actorEmail: string | null,
  callerRole: CircleRole,
  input: CompleteCareTaskInput
): Promise<CareTask> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Fetch task FOR UPDATE
    const taskRes = await client.query(
      `SELECT * FROM care_tasks WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
      [taskId, circleId]
    );
    if (taskRes.rows.length === 0) {
      const err = new Error('Care task not found');
      (err as unknown as { code: string }).code = 'TASK_NOT_FOUND';
      throw err;
    }
    const task = taskRes.rows[0];

    if (task.status === 'COMPLETED') {
      const err = new Error('Task is already completed');
      (err as unknown as { code: string }).code = 'TASK_ALREADY_COMPLETED';
      throw err;
    }
    if (['CANCELLED', 'ARCHIVED'].includes(task.status)) {
      const err = new Error(`Cannot complete a task that is ${task.status.toLowerCase()}`);
      (err as unknown as { code: string }).code = 'INVALID_TASK_STATE';
      throw err;
    }

    // Helper restriction: Helper can only complete assigned tasks
    if (callerRole === 'HELPER' && task.assigned_member_id && task.assigned_member_id !== actorId) {
      const err = new Error('Helpers can only complete tasks assigned to them');
      (err as unknown as { code: string }).code = 'FORBIDDEN';
      throw err;
    }

    // 2. Update task
    const updateRes = await client.query(
      `UPDATE care_tasks
       SET 
         status = 'COMPLETED',
         completed_by = $1,
         completed_at = NOW(),
         completion_notes = $2,
         updated_at = NOW()
       WHERE id = $3 AND circle_id = $4
       RETURNING *`,
      [actorId, input.notes || null, taskId, circleId]
    );
    const updated = updateRes.rows[0];

    // 3. Audit log
    const actorLabel = actorEmail || callerRole;
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'TASK_COMPLETED', 'task', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        taskId,
        JSON.stringify({
          hasNotes: Boolean(input.notes),
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updated.id,
      circleId: updated.circle_id,
      title: updated.title,
      description: updated.description,
      dueDate: formatDate(updated.due_date),
      dueTime: updated.due_time ? String(updated.due_time).slice(0, 5) : null,
      priority: updated.priority,
      assignedMemberId: updated.assigned_member_id,
      status: updated.status,
      completedBy: updated.completed_by,
      completedAt: formatIso(updated.completed_at),
      completionNotes: updated.completion_notes,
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
 * Archives / cancels a care task.
 * - OWNER only.
 */
export async function archiveCareTask(
  circleId: string,
  taskId: string,
  actorId: string,
  actorEmail: string | null
): Promise<CareTask> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const taskRes = await client.query(
      `SELECT * FROM care_tasks WHERE id = $1 AND circle_id = $2 FOR UPDATE`,
      [taskId, circleId]
    );
    if (taskRes.rows.length === 0) {
      const err = new Error('Care task not found');
      (err as unknown as { code: string }).code = 'TASK_NOT_FOUND';
      throw err;
    }

    const updatedRes = await client.query(
      `UPDATE care_tasks SET status = 'ARCHIVED', updated_at = NOW() WHERE id = $1 AND circle_id = $2 RETURNING *`,
      [taskId, circleId]
    );
    const updated = updatedRes.rows[0];

    // Audit log
    const actorLabel = actorEmail || 'Owner';
    await client.query(
      `INSERT INTO audit_logs (circle_id, actor_id, actor_label, action, resource_type, resource_id, details)
       VALUES ($1, $2, $3, 'TASK_ARCHIVED', 'task', $4, $5)`,
      [
        circleId,
        actorId,
        actorLabel,
        taskId,
        JSON.stringify({
          status: 'ARCHIVED',
        }),
      ]
    );

    await client.query('COMMIT');

    return {
      id: updated.id,
      circleId: updated.circle_id,
      title: updated.title,
      description: updated.description,
      dueDate: formatDate(updated.due_date),
      dueTime: updated.due_time ? String(updated.due_time).slice(0, 5) : null,
      priority: updated.priority,
      assignedMemberId: updated.assigned_member_id,
      status: updated.status,
      completedBy: updated.completed_by,
      completedAt: updated.completed_at ? formatIso(updated.completed_at) : null,
      completionNotes: updated.completion_notes,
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
