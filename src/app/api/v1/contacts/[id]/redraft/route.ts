// ============================================================
// POST /api/v1/contacts/<id>/redraft — write the reply draft again
// from the whole chat. Drafts only: nothing is sent.
// (scope: assistant:control)
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { redraftReply } from '@/lib/hermes/assistant-control';

export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'assistant:control');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Contact not found', 404);
    const r = await redraftReply(ctx.supabase, ctx.accountId, id);
    if (!r.ok) return fail(r.status === 404 ? 'not_found' : 'bad_request', r.error, r.status);
    return ok({ task_id: r.task_id, draft: r.draft });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
