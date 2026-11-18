import { Router, type Request, type Response } from 'express';
import { checkDatabase } from '../db/client.js';
import { checkAuth } from '../middleware/auth.js';
import type { HealthResponse } from '@kinova/shared';

const router = Router();

/**
 * GET /health
 * Public endpoint — no auth required.
 * Reports API status, database connectivity, and auth configuration.
 */
router.get('/health', async (_req: Request, res: Response): Promise<void> => {
  const [dbOk, authOk] = await Promise.all([checkDatabase(), checkAuth()]);

  const health: HealthResponse = {
    status: dbOk && authOk ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    version: '0.1.0',
    services: {
      database: dbOk ? 'connected' : 'error',
      auth: authOk ? 'configured' : 'error',
    },
  };

  const statusCode = health.status === 'ok' ? 200 : 503;
  res.status(statusCode).json(health);
});

export default router;
