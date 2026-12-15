// PATCH /api/v1/deals/{id} — { stage?, est_commission?, next_action?, salesforce_enquiry_id? } (scope: deals:write)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { BoardError, patchDeal, type DealPatch } from '@/lib/hermes/board-actions';
import { loadBoard } from '@/lib/hermes/board';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'deals:write');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Deal not found', 404);
    const body = (await request.json().catch(() => null)) as DealPatch | null;
    if (!body || typeof body !== 'object') return fail('bad_request', 'Request body must be a JSON object', 400);
    try {
      await patchDeal(ctx.supabase, ctx.accountId, id, body);
    } catch (e) {
      if (e instanceof BoardError) return fail(e.status === 404 ? 'not_found' : e.status >= 500 ? 'internal' : 'bad_request', e.message, e.status);
      throw e;
    }
    const board = await loadBoard(ctx.supabase, ctx.accountId);
    const card = Object.values(board.columns).flat().find((c) => c.deal_id === id) ?? null;
    return ok({ deal_id: id, card });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
