// ============================================================
// PATCH /api/v1/tasks/{id} — complete, cancel, snooze or reschedule
// (scope: tasks:write). Snoozing needs a new `due_at`.
// ============================================================

import { after } from 'next/server';
import { syncCalendar } from '@/lib/google/calendar';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { isUuid } from '@/lib/api/v1/pagination';
import { TASK_SELECT, parseTaskUpdate, logActivity, HermesInputError } from '@/lib/hermes/tasks';

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireApiKey(request, 'tasks:write');
    const { id } = await params;
    if (!isUuid(id)) return fail('not_found', 'Task not found', 404);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return fail('bad_request', 'Request body must be a JSON object', 400);

    const updates = parseTaskUpdate(body);
    const { data, error } = await ctx.supabase
      .from('tasks')
      .update(updates)
      .eq('account_id', ctx.accountId)
      .eq('id', id)
      .select(TASK_SELECT)
      .maybeSingle();
    if (error) {
      console.error('[api/v1/tasks/:id] update error:', error);
      return fail('internal', 'Failed to update task', 500);
    }
    if (!data) return fail('not_found', 'Task not found', 404);
    await logActivity(ctx.supabase, ctx.accountId, {
      actor: 'hermes', action: 'task.updated', record_type: 'task', record_id: id, payload: updates, result: 'ok',
    });
    after(() => syncCalendar(ctx.supabase, ctx.accountId).catch(() => undefined));
    return ok(data);
  } catch (err) {
    if (err instanceof HermesInputError) return fail('bad_request', err.message, 400);
    return toApiErrorResponse(err);
  }
}
