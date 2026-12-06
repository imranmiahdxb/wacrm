// ============================================================
// GET /api/v1/assistant/send-list — the Send list: questions for
// Imran, reply drafts, follow-ups and prospecting, each with its draft.
// (scope: assistant:control)
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { loadSendList } from '@/lib/hermes/assistant-control';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'assistant:control');
    return ok(await loadSendList(ctx.supabase, ctx.accountId));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
