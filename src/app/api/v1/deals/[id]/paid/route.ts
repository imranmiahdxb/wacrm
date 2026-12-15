// POST /api/v1/deals/{id}/paid — { amount_received, date } → card moves to Paid, cash total goes up. (scope: deals:write)
// Idempotent: sending the same amount and date again changes nothing.
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { BoardError, markPaid } from '@/lib/hermes/board-actions';
import { loadBoard } from '@/lib/hermes/board';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'deals:write');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Deal not found', 404);
    const b = (await request.json().catch(() => null)) as { amount_received?: number; date?: string } | null;
    if (!b || !(Number(b.amount_received) > 0)) return fail('bad_request', 'amount_received (AED, > 0) is required', 400);
    try {
      await markPaid(ctx.supabase, ctx.accountId, id, Number(b.amount_received), b.date ?? null);
    } catch (e) {
      if (e instanceof BoardError) return fail(e.status === 404 ? 'not_found' : 'bad_request', e.message, e.status);
      throw e;
    }
    const board = await loadBoard(ctx.supabase, ctx.accountId);
    return ok({ deal_id: id, card: board.columns.paid.find((c) => c.deal_id === id) ?? null, cash_this_month: board.summary.cash_this_month });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
