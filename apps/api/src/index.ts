import express, { type Request, type Response } from 'express';
import cors from 'cors';
import { config } from './config.js';
import healthRouter from './routes/health.js';
import meRouter from './routes/me.js';
import circlesRouter from './routes/circles.js';
import membersRouter from './routes/members.js';
import invitationsRouter from './routes/invitations.js';
import transfersRouter from './routes/transfers.js';
import authRouter from './routes/auth.js';
import medicationsRouter from './routes/medications.js';
import tasksRouter from './routes/tasks.js';

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
// Parse explicitly configured origins, trimming whitespace and trailing slashes.
// Wildcards ('*') are strictly excluded to ensure only explicitly allowed origins match.
const allowedOrigins = config.corsOrigin
  .split(',')
  .map(o => o.trim().replace(/\/$/, ''))
  .filter(o => o.length > 0 && o !== '*');

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (tools, curl, health checks, server-to-server)
    if (!origin) return callback(null, true);

    const normalizedOrigin = origin.replace(/\/$/, '');
    if (allowedOrigins.includes(normalizedOrigin)) {
      return callback(null, true);
    }

    // In local development, dynamically permit localhost and 127.0.0.1 on any port (e.g. 5173, 5174)
    if (!config.isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin)) {
      return callback(null, true);
    }

    // Origin not in the explicitly configured list
    return callback(null, false);
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use(healthRouter);
app.use(meRouter);
app.use(circlesRouter);
app.use(membersRouter);
app.use(invitationsRouter);
app.use(transfersRouter);
app.use(authRouter);
app.use(medicationsRouter);
app.use(tasksRouter);

// ---------------------------------------------------------------------------
// 404 fallback
// ---------------------------------------------------------------------------
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
  });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
const host = '0.0.0.0';
app.listen(config.port, host, () => {
  console.log(`✅ Kinova API listening on ${host}:${config.port}`);
  console.log(`   Health: http://localhost:${config.port}/health`);
  console.log(`   Environment: ${config.isProduction ? 'production' : 'development'}`);
});

export default app;
