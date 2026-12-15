// GET /api/v1/summary — cash this month, weighted pipeline, replies owed, outreach done. (scope: board:read)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { loadBoard } from '@/lib/hermes/board';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'board:read');
    return ok((await loadBoard(ctx.supabase, ctx.accountId)).summary);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
