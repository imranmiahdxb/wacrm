// POST /api/v1/outreach/{id}/skip — drop it from today's batch (pulls it back if approved but not sent yet). (scope: messages:send)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { skipRow, OutreachError } from '@/lib/hermes/outreach';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Not found', 404);
    try {
      await skipRow(ctx.supabase, ctx.accountId, id);
      return ok({ id, status: 'skipped' });
    } catch (e) {
      if (e instanceof OutreachError) return fail(e.status === 404 ? 'not_found' : e.status === 409 ? 'conflict' : 'bad_request', e.message, e.status);
      throw e;
    }
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
