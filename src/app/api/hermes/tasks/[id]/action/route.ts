// ============================================================
// POST /api/hermes/tasks/<id>/action — what he does from the phone:
// done, snooze, reschedule, cancel or confirm a viewing. Applied to
// the task, its follow-up and Google Calendar straight away.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { applyPhoneAction, parsePhoneAction } from '@/lib/hermes/phone-actions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const action = parsePhoneAction(await request.json().catch(() => null));
    if (!UUID.test(id) || !action) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const db = supabaseAdmin();
    const { data: s } = await db.from('assistant_settings').select('timezone').eq('account_id', accountId).maybeSingle();
    const r = await applyPhoneAction(db, accountId, id, action, (s?.timezone as string | null) ?? 'Asia/Dubai');
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
