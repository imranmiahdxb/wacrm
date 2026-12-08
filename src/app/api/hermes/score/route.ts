// GET /api/hermes/score — month and week scoreboard. PATCH { monthly_target } — his commission target (AED).

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadScore } from '@/lib/hermes/scoreboard';

export async function GET() {
  try {
    const { accountId } = await requireRole('agent');
    const db = supabaseAdmin();
    const { data: s } = await db.from('assistant_settings').select('timezone').eq('account_id', accountId).maybeSingle();
    return NextResponse.json(await loadScore(db, accountId, (s?.timezone as string | null) ?? 'Asia/Dubai'));
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const body = (await request.json().catch(() => null)) as { monthly_target?: unknown } | null;
    const n = Number(body?.monthly_target);
    if (!Number.isFinite(n) || n < 0 || n > 100_000_000) return NextResponse.json({ error: 'Bad target' }, { status: 400 });
    const { error } = await supabaseAdmin().from('assistant_settings').update({ monthly_target: Math.round(n) || null }).eq('account_id', accountId);
    if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
