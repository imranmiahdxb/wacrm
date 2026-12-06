// ============================================================
// POST /api/v1/contacts/<id>/notes — rewrite this client's AI notes
// from the WhatsApp chat now. (scope: assistant:control)
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { refreshNotes } from '@/lib/hermes/assistant-control';

export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'assistant:control');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Contact not found', 404);
    const r = await refreshNotes(ctx.supabase, ctx.accountId, id);
    if (!r.ok) return fail(r.status === 404 ? 'not_found' : 'unavailable', r.error, r.status);
    return ok({ notes: r.summary });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
