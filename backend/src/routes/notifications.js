import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const listQuery = z.object({
  unread: z.enum(['true', 'false']).default('false'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const dto = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  read: !!n.read_at,
  createdAt: n.created_at,
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const { unread, page, limit } = parsed.data;
    const onlyUnread = unread === 'true';

    const [rows, total, count] = await Promise.all([
      query(
        `SELECT id, type, title, body, read_at, created_at FROM notifications
          WHERE user_id = $1 AND ($2::boolean = FALSE OR read_at IS NULL)
          ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
        [req.user.id, onlyUnread, limit, (page - 1) * limit]
      ),
      query(
        'SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND ($2::boolean = FALSE OR read_at IS NULL)',
        [req.user.id, onlyUnread]
      ),
      query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]),
    ]);
    res.json({ total: total.rows[0].n, unreadCount: count.rows[0].n, page, limit, items: rows.rows.map(dto) });
  })
);

// Cheap endpoint for the bell badge.
router.get(
  '/unread-count',
  asyncHandler(async (req, res) => {
    const r = await query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ unreadCount: r.rows[0].n });
  })
);

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    const r = await query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    res.json({ updated: r.rowCount });
  })
);

router.post(
  '/:id/read',
  asyncHandler(async (req, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new HttpError(404, 'Notification not found');
    const r = await query('UPDATE notifications SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [
      id.data,
      req.user.id,
    ]);
    if (!r.rowCount) throw new HttpError(404, 'Notification not found');
    res.json({ message: 'Marked as read' });
  })
);

export default router;
