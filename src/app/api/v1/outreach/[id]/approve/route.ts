// POST /api/v1/outreach/{id}/approve — queue the send at a human pace (body: { message? } to send an edited text). Idempotent. (scope: messages:send)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { approveRow, OutreachError } from '@/lib/hermes/outreach';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'messages:send');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Not found', 404);
    try {
      const b = (await request.json().catch(() => null)) as { message?: string } | null;
      return ok({ id, ...(await approveRow(ctx.supabase, ctx.accountId, id, b?.message ?? null)) });
    } catch (e) {
      if (e instanceof OutreachError) return fail(e.status === 404 ? 'not_found' : e.status === 409 ? 'conflict' : 'bad_request', e.message, e.status);
      throw e;
    }
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
