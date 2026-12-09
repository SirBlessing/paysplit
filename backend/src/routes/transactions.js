import { Router } from 'express';
import { z } from 'zod';
import { HttpError, asyncHandler } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';
import { getFeedItem, queryFeed, toFeedDto } from '../services/feed.js';
import { writeReceipt } from '../services/receipt.js';

const router = Router();
router.use(requireAuth);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');

const listQuery = z.object({
  filter: z.enum(['all', 'salary', 'wallet', 'beneficiary']).default('all'),
  flow: z.enum(['in', 'out']).optional(), // wallet filter only: money into / out of wallets
  q: z.string().trim().max(60).optional(),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

const parse = (schema, input) => {
  const r = schema.safeParse(input);
  if (!r.success) throw new HttpError(400, 'Invalid query', r.error.flatten().fieldErrors);
  return r.data;
};

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const p = parse(listQuery, req.query);
    const { total, rows } = await queryFeed(req.user.id, { ...p, offset: (p.page - 1) * p.limit });
    res.json({ total, page: p.page, limit: p.limit, items: rows.map(toFeedDto) });
  })
);

// ── Statement (CSV) ──
// Spreadsheet apps run text starting with = + - @ as formulas. Names come from banks/users, so neutralise them.
const csvText = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};
const naira = (kobo) => (kobo / 100).toFixed(2);

const exportQuery = listQuery.pick({ filter: true, flow: true, q: true, from: true, to: true });
const MAX_EXPORT_ROWS = 10_000;

router.get(
  '/export.csv',
  asyncHandler(async (req, res) => {
    const p = parse(exportQuery, req.query);
    const { rows } = await queryFeed(req.user.id, { ...p, limit: MAX_EXPORT_ROWS, offset: 0 });
    const dto = rows.map(toFeedDto);

    const header = ['Date (Lagos)', 'Reference', 'Description', 'Category', 'Type', 'Status', 'Amount (NGN)'];
    const lines = [header.map(csvText).join(',')];
    for (const t of dto) {
      const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Africa/Lagos', hour12: false }).format(new Date(t.createdAt));
      lines.push(
        [
          csvText(date),
          csvText(t.reference),
          csvText(t.destination),
          csvText(t.category),
          csvText(t.destType),
          csvText(t.status),
          naira(t.amountKobo), // plain number so spreadsheets can sum it
        ].join(',')
      );
    }

    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="paysplit-statement-${stamp}.csv"`);
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`); // BOM so Excel reads UTF-8 names correctly
  })
);

const txnId = (req) => {
  const r = z.string().uuid().safeParse(req.params.id);
  if (!r.success) throw new HttpError(404, 'Transaction not found');
  return r.data;
};

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const found = await getFeedItem(req.user.id, txnId(req));
    if (!found) throw new HttpError(404, 'Transaction not found');
    const { row, ruleName } = found;
    res.json({
      transaction: {
        ...toFeedDto(row),
        settlementReference: row.transfer_reference || row.ledger_reference,
        providerCode: row.paystack_transfer_code || null,
        ruleName,
      },
    });
  })
);

router.get(
  '/:id/receipt.pdf',
  asyncHandler(async (req, res) => {
    const found = await getFeedItem(req.user.id, txnId(req));
    if (!found) throw new HttpError(404, 'Transaction not found');
    const { row, ruleName } = found;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="receipt-${row.display_ref}.pdf"`);
    writeReceipt(res, {
      item: row,
      ruleName,
      settlementReference: row.transfer_reference || row.ledger_reference,
      transferCode: row.paystack_transfer_code,
      customerName: `${req.user.first_name} ${req.user.last_name}`,
    });
  })
);

export default router;
