// ============================================================
// GET   /api/v1/assistant — cover mode, sending switch, reader status
//                           and replies waiting to send.
// PATCH /api/v1/assistant — change them. (scope: assistant:control)
//
// Body (all optional):
//   { "cover": "off" | "today" | <minutes>,
//     "cover_can_send": true|false,   // the "Cover mode can reply for me" switch
//     "draft_replies": true|false,
//     "cancel_waiting": true }        // cancel cover replies not sent yet
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { assistantStatus, updateAssistant, type AssistantPatch } from '@/lib/hermes/assistant-control';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'assistant:control');
    return ok(await assistantStatus(ctx.supabase, ctx.accountId));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'assistant:control');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return fail('bad_request', 'Request body must be a JSON object', 400);
    const p: AssistantPatch = {};
    if (body.cover !== undefined) {
      if (body.cover === 'off' || body.cover === 'today') p.cover = body.cover;
      else if (typeof body.cover === 'number' && Number.isFinite(body.cover) && body.cover > 0) p.cover = body.cover;
      else return fail('bad_request', "'cover' must be \"off\", \"today\" or a number of minutes", 400);
    }
    for (const k of ['cover_can_send', 'draft_replies', 'cancel_waiting'] as const) {
      if (body[k] === undefined) continue;
      if (typeof body[k] !== 'boolean') return fail('bad_request', `'${k}' must be true or false`, 400);
      p[k] = body[k] as boolean;
    }
    return ok(await updateAssistant(ctx.supabase, ctx.accountId, p));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
