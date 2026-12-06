// ============================================================
// GET /api/hermes/calendar/<token> — Imran's to-dos and follow-ups as
// a calendar feed (.ics). The token is the long random value in
// assistant_settings.calendar_token; it can be replaced from the To-do
// page, which turns the old address off.
// ============================================================

import { supabaseAdmin } from '@/lib/ai/admin-client';
import { buildIcs, type CalendarTask } from '@/lib/hermes/calendar';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token: raw } = await params;
  const token = raw.replace(/\.ics$/, '');
  if (!/^[0-9a-f]{48,128}$/.test(token)) return new Response('Not found', { status: 404 });
  const db = supabaseAdmin();
  const { data: s } = await db.from('assistant_settings').select('account_id').eq('calendar_token', token).maybeSingle();
  if (!s?.account_id) return new Response('Not found', { status: 404 });

  const now = Date.now();
  const { data } = await db
    .from('tasks')
    .select('id, title, reason, draft_message, due_at, priority, type, contact:contacts(name, phone)')
    .eq('account_id', s.account_id)
    .eq('status', 'open')
    .not('due_at', 'is', null)
    .gte('due_at', new Date(now - 14 * 86400_000).toISOString())
    .lte('due_at', new Date(now + 120 * 86400_000).toISOString())
    .order('due_at', { ascending: true })
    .limit(1000);

  const appUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '') || 'https://hermes-crm-seven.vercel.app';
  const body = buildIcs((data ?? []) as unknown as CalendarTask[], { appUrl });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="hermes-todo.ics"',
      'Cache-Control': 'no-store',
    },
  });
}
