// ============================================================
// GET  /api/v1/tasks  — list tasks (scope: tasks:read)
//   ?status=open|done|snoozed|cancelled (default open)
//   ?contact_id=<uuid>   ?due_before=<ISO>
// POST /api/v1/tasks  — create a task (scope: tasks:write)
// ============================================================

import { after } from 'next/server';
import { syncCalendar } from '@/lib/google/calendar';
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, okList, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { parseListParams, keysetFilter, buildPage, isUuid } from '@/lib/api/v1/pagination';
import {
  TASK_SELECT,
  TASK_STATUSES,
  parseNewTask,
  contactInAccount,
  logActivity,
  HermesInputError,
} from '@/lib/hermes/tasks';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'tasks:read');
    const { limit, cursor } = parseListParams(request);
    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? 'open';
    if (!(TASK_STATUSES as readonly string[]).includes(status)) {
      return fail('bad_request', `'status' must be one of ${TASK_STATUSES.join(', ')}`, 400);
    }
    const contactId = url.searchParams.get('contact_id');
    if (contactId && !isUuid(contactId)) return fail('bad_request', "'contact_id' must be a UUID", 400);
    const dueBefore = url.searchParams.get('due_before');
    if (dueBefore && Number.isNaN(Date.parse(dueBefore))) {
      return fail('bad_request', "'due_before' must be an ISO 8601 timestamp", 400);
    }

    let query = ctx.supabase.from('tasks').select(TASK_SELECT).eq('account_id', ctx.accountId).eq('status', status);
    if (contactId) query = query.eq('contact_id', contactId);
    if (dueBefore) query = query.lte('due_at', new Date(dueBefore).toISOString());
    query = query.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limit + 1);
    const kf = keysetFilter(cursor);
    if (kf) query = query.or(kf);

    const { data, error } = await query;
    if (error) {
      console.error('[api/v1/tasks] list error:', error);
      return fail('internal', 'Failed to list tasks', 500);
    }
    const { items, nextCursor } = buildPage((data ?? []) as Array<{ created_at: string; id: string }>, limit);
    return okList(items, nextCursor);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'tasks:write');
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return fail('bad_request', 'Request body must be a JSON object', 400);

    const task = parseNewTask(body);
    if (task.contact_id && !(await contactInAccount(ctx.supabase, ctx.accountId, task.contact_id))) {
      return fail('not_found', 'Contact not found', 404);
    }

    const { data, error } = await ctx.supabase
      .from('tasks')
      .insert({ ...task, account_id: ctx.accountId, source: 'hermes' })
      .select(TASK_SELECT)
      .single();
    if (error) {
      console.error('[api/v1/tasks] create error:', error);
      return fail('internal', 'Failed to create task', 500);
    }
    await logActivity(ctx.supabase, ctx.accountId, {
      actor: 'hermes', action: 'task.created', record_type: 'task', record_id: data.id, result: 'ok',
    });
    after(() => syncCalendar(ctx.supabase, ctx.accountId).catch(() => undefined));
    return ok(data, 201);
  } catch (err) {
    if (err instanceof HermesInputError) return fail('bad_request', err.message, 400);
    return toApiErrorResponse(err);
  }
}
