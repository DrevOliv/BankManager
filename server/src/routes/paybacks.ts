import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { linkPayback, paybackDetails, paybackMonth, unlinkPayback } from '../paybacks.js';
import { resolvePeriod } from '../period.js';
import { totals } from '../stats.js';
import { addDays } from '../util.js';

export async function paybackRoutes(app: FastifyInstance) {
  // The "Split bills" page for one period.
  app.get('/api/paybacks', async (req) => {
    const { month } = z.object({ month: z.string().optional() }).parse(req.query);
    const p = await resolvePeriod(month);
    const [data, t] = await Promise.all([paybackMonth(p.start, p.end), totals(p.start, p.end)]);
    return { month: p.key, period: { start: p.start, end: addDays(p.end, -1) }, spent: t.spent, paidBack: t.paidBack, ...data };
  });

  // Links and likely matches for one transaction (a purchase, or money you received).
  app.get<{ Params: { id: string } }>('/api/transactions/:id/paybacks', async (req) => paybackDetails(Number(req.params.id)));

  app.post('/api/paybacks', async (req) => {
    const body = z.object({ expenseId: z.number().int(), incomingId: z.number().int() }).parse(req.body);
    return linkPayback(body.expenseId, body.incomingId);
  });

  app.delete<{ Params: { id: string } }>('/api/paybacks/:id', async (req) => unlinkPayback(Number(req.params.id)));
}
