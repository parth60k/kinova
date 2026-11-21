import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  requireCircleMember,
  requireCirclePermission,
  requireActiveCircle,
} from '../middleware/circle.js';
import {
  CreateMedicationScheduleSchema,
  UpdateMedicationScheduleSchema,
  ConfirmDoseSchema,
} from '@kinova/shared';
import {
  listMedicationSchedules,
  getMedicationSchedule,
  createMedicationSchedule,
  updateMedicationSchedule,
  archiveMedicationSchedule,
  listDoseInstances,
  confirmDose,
} from '../services/medicationService.js';

const router = Router();
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function handleMedicationError(err: unknown, res: Response): void {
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
    errorObj.code === 'SCHEDULE_ARCHIVED' ||
    errorObj.code === 'CIRCLE_CLOSED'
  ) {
    res.status(400).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  if (errorObj.code === 'SCHEDULE_NOT_FOUND' || errorObj.code === 'DOSE_NOT_FOUND') {
    res.status(404).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  if (errorObj.code === 'DOSE_ALREADY_CONFIRMED') {
    res.status(409).json({
      success: false,
      error: { code: errorObj.code, message: errorObj.message },
    });
    return;
  }
  console.error('Medication error:', err);
  res.status(500).json({
    success: false,
    error: { code: 'INTERNAL_ERROR', message: errorObj.message || 'Failed to process medication request' },
  });
}

/**
 * GET /api/circles/:circleId/medications
 * Lists medication schedules for a circle.
 */
router.get(
  '/api/circles/:circleId/medications',
  requireAuth,
  requireCircleMember,
  requireCirclePermission('view_medications'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const schedules = await listMedicationSchedules(circle.id, circleMember.role, appUser.id);
      res.status(200).json({
        success: true,
        data: schedules,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/medications
 * Creates a medication schedule (OWNER only).
 */
router.post(
  '/api/circles/:circleId/medications',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_medications'),
  async (req: Request, res: Response): Promise<void> => {
    const parseResult = CreateMedicationScheduleSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid medication schedule payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const appUser = req.appUser!;

      const schedule = await createMedicationSchedule(
        circle.id,
        appUser.id,
        appUser.email,
        parseResult.data
      );

      res.status(201).json({
        success: true,
        data: schedule,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * GET /api/circles/:circleId/medications/doses
 * Lists dose tracking instances (all circle roles, helper filtered).
 * Note: Must be placed before /:scheduleId route.
 */
router.get(
  '/api/circles/:circleId/medications/doses',
  requireAuth,
  requireCircleMember,
  requireCirclePermission('view_medications'),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const filters = {
        scheduleId: typeof req.query.scheduleId === 'string' ? req.query.scheduleId : undefined,
        startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
        endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
      };

      const doses = await listDoseInstances(circle.id, circleMember.role, appUser.id, filters);
      res.status(200).json({
        success: true,
        data: doses,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/medications/doses/:doseId/confirm
 * Confirms a dose instance as TAKEN, SKIPPED, or NEEDS_ASSISTANCE.
 * Note: Must be placed before /:scheduleId route.
 */
router.post(
  '/api/circles/:circleId/medications/doses/:doseId/confirm',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('confirm_dose'),
  async (req: Request, res: Response): Promise<void> => {
    const rawDoseId = req.params.doseId;
    const doseId = Array.isArray(rawDoseId) ? rawDoseId[0] : rawDoseId;

    if (!doseId || !UUID_REGEX.test(doseId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid dose ID format' },
      });
      return;
    }

    const parseResult = ConfirmDoseSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid dose confirmation payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const updatedDose = await confirmDose(
        circle.id,
        doseId,
        appUser.id,
        appUser.email,
        circleMember.role,
        parseResult.data
      );

      res.status(200).json({
        success: true,
        data: updatedDose,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * GET /api/circles/:circleId/medications/:scheduleId
 * Gets a single medication schedule.
 */
router.get(
  '/api/circles/:circleId/medications/:scheduleId',
  requireAuth,
  requireCircleMember,
  requireCirclePermission('view_medications'),
  async (req: Request, res: Response): Promise<void> => {
    const rawScheduleId = req.params.scheduleId;
    const scheduleId = Array.isArray(rawScheduleId) ? rawScheduleId[0] : rawScheduleId;

    if (!scheduleId || !UUID_REGEX.test(scheduleId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid schedule ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;
      const schedule = await getMedicationSchedule(
        circle.id,
        scheduleId,
        circleMember.role,
        appUser.id
      );

      res.status(200).json({
        success: true,
        data: schedule,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * PATCH /api/circles/:circleId/medications/:scheduleId
 * Updates a medication schedule (OWNER only).
 */
router.patch(
  '/api/circles/:circleId/medications/:scheduleId',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_medications'),
  async (req: Request, res: Response): Promise<void> => {
    const rawScheduleId = req.params.scheduleId;
    const scheduleId = Array.isArray(rawScheduleId) ? rawScheduleId[0] : rawScheduleId;

    if (!scheduleId || !UUID_REGEX.test(scheduleId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid schedule ID format' },
      });
      return;
    }

    const parseResult = UpdateMedicationScheduleSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid medication update payload',
          details: parseResult.error.flatten().fieldErrors,
        },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const updated = await updateMedicationSchedule(
        circle.id,
        scheduleId,
        appUser.id,
        appUser.email,
        circleMember.role,
        parseResult.data
      );

      res.status(200).json({
        success: true,
        data: updated,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

/**
 * POST /api/circles/:circleId/medications/:scheduleId/archive
 * Archives a medication schedule (OWNER only).
 */
router.post(
  '/api/circles/:circleId/medications/:scheduleId/archive',
  requireAuth,
  requireCircleMember,
  requireActiveCircle,
  requireCirclePermission('manage_medications'),
  async (req: Request, res: Response): Promise<void> => {
    const rawScheduleId = req.params.scheduleId;
    const scheduleId = Array.isArray(rawScheduleId) ? rawScheduleId[0] : rawScheduleId;

    if (!scheduleId || !UUID_REGEX.test(scheduleId)) {
      res.status(400).json({
        success: false,
        error: { code: 'INVALID_ID', message: 'Invalid schedule ID format' },
      });
      return;
    }

    try {
      const circle = req.circle!;
      const circleMember = req.circleMember!;
      const appUser = req.appUser!;

      const archived = await archiveMedicationSchedule(
        circle.id,
        scheduleId,
        appUser.id,
        appUser.email,
        circleMember.role
      );

      res.status(200).json({
        success: true,
        data: archived,
      });
    } catch (err) {
      handleMedicationError(err, res);
    }
  }
);

export default router;
