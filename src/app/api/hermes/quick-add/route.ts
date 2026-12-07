// POST /api/hermes/quick-add — a viewing, follow-up or note added from the phone.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { applyQuickAdd, parseQuickAdd } from '@/lib/hermes/quick-add';

export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('agent');
    const q = parseQuickAdd(await request.json().catch(() => null));
    if (!q) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const db = supabaseAdmin();
    const { data: s } = await db.from('assistant_settings').select('timezone').eq('account_id', accountId).maybeSingle();
    const r = await applyQuickAdd(db, accountId, userId, q, (s?.timezone as string | null) ?? 'Asia/Dubai');
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
