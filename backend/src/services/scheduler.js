import crypto from 'node:crypto';
import { Router } from 'express';
import { query } from '../config/db.js';
import { runSplit } from './engine.js';
import { reconcileTransfers } from './transfers.js';
import { HttpError, asyncHandler } from '../utils/http.js';

/*
 * Why not a job queue? Free hosts sleep idle servers and poolers break queue locks.
 * Instead every step below is safe to run any number of times, from any instance:
 *  - transfers are claimed atomically,
 *  - a pay cycle is guarded by UNIQUE (user_id, cycle_key) in the database.
 * Two ticks overlapping simply do nothing the second time.
 *
 * Ticks come from (1) a timer inside the server and (2) POST /api/internal/tick, which an
 * external pinger (cron-job.org, UptimeRobot) calls every minute. That also wakes a sleeping host.
 */

function lagosToday() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return { day: Number(parts.day), cycleKey: `cycle:${parts.year}-${parts.month}` };
}

/**
 * Payday sweep: users whose payday has come this month, who have income that was never split
 * (e.g. it arrived before they created rules) and active rules, and no run for this month's cycle.
 */
export async function runDueCycles() {
  const { day, cycleKey } = lagosToday();
  const due = await query(
    `SELECT u.id FROM users u
      WHERE u.payday_day IS NOT NULL AND u.payday_day <= $1
        AND EXISTS (SELECT 1 FROM pay_ins p WHERE p.user_id = u.id AND p.split_run_id IS NULL)
        AND EXISTS (SELECT 1 FROM split_rules r WHERE r.user_id = u.id AND r.deleted_at IS NULL AND r.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM split_runs s WHERE s.user_id = u.id AND s.cycle_key = $2)
      LIMIT 50`,
    [day, cycleKey]
  );
  let ran = 0;
  for (const row of due.rows) {
    try {
      const r = await runSplit(row.id, { trigger: 'auto', cycleKey });
      if (r.runId && !r.duplicate) ran++;
    } catch (err) {
      console.error(`[cycle] split failed for user ${row.id}:`, err.message);
    }
  }
  return { cycleKey, ran };
}

let ticking = false;
export async function tick() {
  if (ticking) return { skipped: true }; // don't overlap inside one process
  ticking = true;
  try {
    const transfers = await reconcileTransfers().catch((e) => {
      console.error('[tick] reconcile failed:', e.message);
      return null;
    });
    const cycles = await runDueCycles().catch((e) => {
      console.error('[tick] cycles failed:', e.message);
      return null;
    });
    return { transfers, cycles };
  } finally {
    ticking = false;
  }
}

export function startScheduler() {
  if (process.env.SCHEDULER === 'off') return () => {};
  const first = setTimeout(tick, 10_000);
  const every = setInterval(tick, 60_000);
  first.unref();
  every.unref();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

// POST /api/internal/tick  (header: x-cron-secret)
export const cronRouter = Router();
cronRouter.post(
  '/tick',
  asyncHandler(async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret) throw new HttpError(503, 'Cron is not configured');
    const given = Buffer.from(String(req.get('x-cron-secret') || ''));
    const want = Buffer.from(secret);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
      throw new HttpError(401, 'Unauthorized');
    }
    res.json(await tick());
  })
);
