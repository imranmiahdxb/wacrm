// GET /api/v1/outreach/today — today's owner batch with status (pending / approved / sent / replied / skipped / failed). (scope: board:read)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { loadOutreachDay } from '@/lib/hermes/outreach';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'board:read');
    return ok(await loadOutreachDay(ctx.supabase, ctx.accountId));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
