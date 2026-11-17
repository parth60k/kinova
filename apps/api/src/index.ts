import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import healthRouter from './routes/health.js';
import meRouter from './routes/me.js';

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
const allowedOrigins = config.corsOrigin.split(',').map(o => o.trim());

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (tools, curl, server-to-server)
    if (!origin) return callback(null, true);

    // If wildcard '*' is specified, dynamically reflect origin for credentials support
    if (allowedOrigins.includes('*')) {
      return callback(null, origin);
    }

    // Check exact match or Cloudflare Pages domains
    if (
      allowedOrigins.includes(origin) ||
      (origin.endsWith('.pages.dev') && allowedOrigins.some(ao => ao.includes('pages.dev')))
    ) {
      return callback(null, origin);
    }

    // Allow localhost in non-production
    if (!config.isProduction && (origin.includes('localhost') || origin.includes('127.0.0.1'))) {
      return callback(null, origin);
    }

    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
app.use(healthRouter);
app.use(meRouter);

// ---------------------------------------------------------------------------
// 404 fallback
// ---------------------------------------------------------------------------
app.use((_req, res) => {
  res.status(404).json({
    success: false,
    error: { code: 'NOT_FOUND', message: 'Endpoint not found' },
  });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
app.listen(config.port, () => {
  console.log(`✅ Kinova API listening on port ${config.port}`);
  console.log(`   Health: http://localhost:${config.port}/health`);
  console.log(`   Environment: ${config.isProduction ? 'production' : 'development'}`);
});

export default app;
