// GET /api/v1/board — every Money Board card grouped by column, plus the summary strip. (scope: board:read)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { COLUMN_LABEL, loadBoard } from '@/lib/hermes/board';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'board:read');
    const board = await loadBoard(ctx.supabase, ctx.accountId);
    return ok({ column_labels: COLUMN_LABEL, columns: board.columns, summary: board.summary });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
