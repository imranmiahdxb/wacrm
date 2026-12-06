// ============================================================
// POST /api/v1/calls — log a call and book the follow-up
// (scope: calls:write)
//
// Body:
//   contact_id   uuid (required)
//   consent      'announced' | 'refused' | 'debrief_only' (required)
//   summary      short text
//   key_points   { motivation, budget_or_price, timeline, objections,
//                  promises_made, next_step }
//   callback     a CallbackIntent, e.g. { "kind": "tenant_leaving",
//                "leaveDate": "2027-03-01" } — computed into a dated
//                task using the account's callback rules
//   complete_task_id  optional open task this call completes
//
// Only key points are stored — never audio or full transcripts.
// ============================================================

import { after } from 'next/server';
import { syncCalendar } from '@/lib/google/calendar';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { logCall } from '@/lib/hermes/calls';
import { HermesInputError } from '@/lib/hermes/tasks';

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'calls:write');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return fail('bad_request', 'Request body must be a JSON object', 400);
    const result = await logCall(ctx.supabase, ctx.accountId, body);
    if (!result) return fail('not_found', 'Contact not found', 404);
    after(() => syncCalendar(ctx.supabase, ctx.accountId).catch(() => undefined));
    return ok(result, 201);
  } catch (err) {
    if (err instanceof HermesInputError) return fail('bad_request', err.message, 400);
    return toApiErrorResponse(err);
  }
}
