// ============================================================
// GET /api/v1/contacts/{id}/brief — the pre-call brief
// (scope: tasks:read). Who they are, their units, key points from the
// last call, what was promised, and the goal of the next step.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { loadContactBrief } from '@/lib/hermes/brief';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'tasks:read');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Contact not found', 404);
    const brief = await loadContactBrief(ctx.supabase, ctx.accountId, id);
    if (!brief) return fail('not_found', 'Contact not found', 404);
    return ok(brief);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
