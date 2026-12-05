// ============================================================
// GET /api/v1/next-action — the ONE thing to do now (scope: tasks:read)
//
// Returns the highest-ranked open task (due first, then priority,
// then time) with its contact brief, plus how many are due in total.
// Built for the ADHD-friendly "one next action at a time" flow.
// ============================================================

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { TASK_SELECT, rankOpenTasks, type TaskRow } from '@/lib/hermes/tasks';
import { loadContactBrief } from '@/lib/hermes/brief';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'tasks:read');
    const now = new Date();
    // Everything due by end of today plus the next few future items.
    const { data, error } = await ctx.supabase
      .from('tasks')
      .select(TASK_SELECT)
      .eq('account_id', ctx.accountId)
      .eq('status', 'open')
      .order('due_at', { ascending: true })
      .limit(200);
    if (error) {
      console.error('[api/v1/next-action] error:', error);
      return fail('internal', 'Failed to load tasks', 500);
    }
    const tasks = (data ?? []) as TaskRow[];
    const ranked = rankOpenTasks(tasks, now);
    const dueCount = tasks.filter((t) => Date.parse(t.due_at) <= now.getTime()).length;
    const next = ranked[0] ?? null;
    const brief = next?.contact_id ? await loadContactBrief(ctx.supabase, ctx.accountId, next.contact_id) : null;
    return ok({ due_count: dueCount, next, brief });
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
