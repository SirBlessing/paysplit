import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { pool, migrate } from './config/db.js';
import { HttpError } from './utils/http.js';
import authRoutes from './routes/auth.js';
import kycRoutes from './routes/kyc.js';
import walletRoutes from './routes/wallets.js';
import beneficiaryRoutes from './routes/beneficiaries.js';
import ruleRoutes from './routes/rules.js';
import splitRoutes from './routes/splits.js';
import accountRoutes from './routes/account.js';
import webhookRoutes from './routes/webhooks.js';
import dashboardRoutes from './routes/dashboard.js';
import transactionRoutes from './routes/transactions.js';
import notificationRoutes from './routes/notifications.js';
import profileRoutes from './routes/profile.js';
import adminRoutes from './routes/admin.js';
import { cronRouter, startScheduler } from './services/scheduler.js';

const PORT = Number(process.env.PORT) || 4000;
const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:5173';
const isProd = process.env.NODE_ENV === 'production';

if (isProd && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error('JWT_SECRET must be set (32+ chars) in production');
}

const app = express();

app.set('trust proxy', 1); // Render sits behind a proxy
app.disable('x-powered-by');

// Development: one line per request in this terminal, so a failing request is easy to spot.
if (!isProd) {
  app.use((req, res, next) => {
    const t0 = Date.now();
    res.on('finish', () => console.log(`[req] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - t0}ms)`));
    res.on('close', () => {
      if (!res.writableFinished) console.log(`[req] ${req.method} ${req.originalUrl} -> connection closed before the reply (${Date.now() - t0}ms)`);
    });
    next();
  });
}
app.use(helmet());
app.use(cors({ origin: CLIENT_URL, credentials: true }));
app.use(cookieParser());

// Selfie uploads (base64 JPEG) need a bigger body limit than the default below.
app.use('/api/kyc/verify', express.json({ limit: '3mb' }));
// Profile photos arrive as a small base64 JPEG (about 20-60 KB after the browser resizes it).
app.use('/api/profile/avatar', express.json({ limit: '250kb' }));

// Keep the raw body: Paystack webhook signatures are HMAC-SHA512 over the exact bytes.
app.use(
  express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Account and money data must never be served from a browser or proxy cache.
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Global rate limit; auth routes get a stricter one when mounted.
app.use(
  '/api',
  rateLimit({ windowMs: 60_000, limit: Number(process.env.API_RATE_LIMIT) || 300, standardHeaders: true, legacyHeaders: false })
);

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

// ── Routes are mounted here as each batch lands ──
app.use('/api/auth', authRoutes);
app.use('/api/kyc', kycRoutes);
app.use('/api/wallets', walletRoutes);
app.use('/api/beneficiaries', beneficiaryRoutes);
app.use('/api/rules', ruleRoutes);
app.use('/api/splits', splitRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/transactions', transactionRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/internal', cronRouter);

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Central error handler: never leak internals.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', err);
  // HttpErrors are written by us for the user ("We couldn't send the email"); anything else may leak internals.
  const userSafe = err instanceof HttpError || status < 500;
  res.status(status).json({
    error: userSafe ? err.message : 'Something went wrong',
    ...(err.details ? { details: err.details } : {}),
    ...(status < 500 && err.code ? { code: err.code } : {}),
  });
});

async function start() {
  if (process.env.RUN_MIGRATIONS === 'true') await migrate();
  const server = app.listen(PORT, () => console.log(`[api] listening on :${PORT}`));
  // Longer than hosting load balancers' idle timeout (Render/Netlify use ~60s): prevents random 502 / ECONNRESET.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  const stopScheduler = startScheduler();

  const shutdown = (signal) => {
    console.log(`[api] ${signal} received, shutting down`);
    stopScheduler();
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

// Make crashes visible instead of silent. In production the process exits so the host restarts it.
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  if (isProd) process.exit(1);
});

start().catch((err) => {
  console.error('[api] failed to start:', err);
  process.exit(1);
});