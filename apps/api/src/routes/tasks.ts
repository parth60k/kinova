import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import {
  CreateCareTaskSchema,
  UpdateCareTaskSchema,
  CompleteCareTaskSchema,
} from '@kinova/shared';
import {
  listCareTasks,
  getCareTask,
  createCareTask,
  updateCareTask,
  completeCareTask,
  archiveCareTask,
} from '../services/taskService.js';

const router = Router();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function handleTaskError(err: unknown, res: Response): void {
  const errorObj = err as { code?: string; message?: string };
  if (errorObj.code === 'FORBIDDEN') {
    res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: errorObj.message || 'Permission denied' },
    });
    return;
  }
  if (
    errorObj.code === 'ASSIGNEE_NOT_IN_CIRCLE' ||
    errorObj.code === 'INVALID_TASK_STATE' ||
    errorObj.code === 'CIRCLE_CLOSED'
  ) {
    res.status(400).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  if (errorObj.code === 'TASK_NOT_FOUND') {
    res.status(404).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  if (errorObj.code === 'TASK_ALREADY_COMPLETED') {
    res.status(409).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  console.error('Task error:', err);
  res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: errorObj.message || 'Failed to process task request' },
  });
}

/**
 * GET /api/circles/:circleId/tasks
 * Lists care tasks for a circle (all active members, helper filtered).
 */
router.get(
  '/api/circles/:circleId/tasks',
  requireAuth,
  requireCircleMember,
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const filters = {
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        priority: typeof req.query.priority === 'string' ? req.query.priority : undefined,
        assignedMemberId:
          typeof req.query.assignedMemberId === 'string'
            ? req.query.assignedMemberId
            : undefined,
      };

      const tasks = await listCareTasks(circle.id, circleMember.role, appUser.id, filters);
      res.status(200).json({
        success: true,
        data: tasks,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/tasks
 * Creates a care task (OWNER only).
 */
router.post(
  '/api/circles/:circleId/tasks',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_tasks'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = CreateCareTaskSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid care task payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const task = await createCareTask(
        circle.id,
        appUser.id,
        appUser.email,
        parseResult.data
      );

      res.status(201).json({
        success: true,
        data: task,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

/**
 * GET /api/circles/:circleId/tasks/:taskId
 * Gets a single care task.
 */
router.get(
  '/api/circles/:circleId/tasks/:taskId',
  requireAuth,
  requireCircleMember,
  async (req: Request, res: Response): Promise<void> => {
    const rawTaskId = req.params.taskId;
    const taskId = Array.isArray(rawTaskId) ? rawTaskId[0] : rawTaskId;

    if (!taskId || !UUID_REGEX.test(taskId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid task ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const task = await getCareTask(circle.id, taskId);

      res.status(200).json({
        success: true,
        data: task,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

/**
 * PATCH /api/circles/:circleId/tasks/:taskId
 * Updates a care task (OWNER only).
 */
router.patch(
  '/api/circles/:circleId/tasks/:taskId',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_tasks'),
  async (req: Request, res: Response): Promise<void> => {
    const rawTaskId = req.params.taskId;
    const taskId = Array.isArray(rawTaskId) ? rawTaskId[0] : rawTaskId;

    if (!taskId || !UUID_REGEX.test(taskId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid task ID format' },
      });
      return;
    }

    const parseResult = UpdateCareTaskSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task update payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const updated = await updateCareTask(
        circle.id,
        taskId,
        appUser.id,
        appUser.email,
        parseResult.data
      );

      res.status(200).json({
        success: true,
        data: updated,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/tasks/:taskId/complete
 * Marks a task as complete (OWNER, FAMILY_MEMBER, HELPER, RECIPIENT).
 */
router.post(
  '/api/circles/:circleId/tasks/:taskId/complete',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('complete_task'),
  async (req: Request, res: Response): Promise<void> => {
    const rawTaskId = req.params.taskId;
    const taskId = Array.isArray(rawTaskId) ? rawTaskId[0] : rawTaskId;

    if (!taskId || !UUID_REGEX.test(taskId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid task ID format' },
      });
      return;
    }

    const parseResult = CompleteCareTaskSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid task completion payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const completed = await completeCareTask(
        circle.id,
        taskId,
        appUser.id,
        appUser.email,
        circleMember.role,
        parseResult.data
      );

      res.status(200).json({
        success: true,
        data: completed,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/tasks/:taskId/archive
 * Archives a care task (OWNER only).
 */
router.post(
  '/api/circles/:circleId/tasks/:taskId/archive',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_tasks'),
  async (req: Request, res: Response): Promise<void> => {
    const rawTaskId = req.params.taskId;
    const taskId = Array.isArray(rawTaskId) ? rawTaskId[0] : rawTaskId;

    if (!taskId || !UUID_REGEX.test(taskId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid task ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const archived = await archiveCareTask(
        circle.id,
        taskId,
        appUser.id,
        appUser.email
      );

      res.status(200).json({
        success: true,
        data: archived,
      });
    } catch (err) {
      handleTaskError(err, res);
    }
  }
);

export default router;
