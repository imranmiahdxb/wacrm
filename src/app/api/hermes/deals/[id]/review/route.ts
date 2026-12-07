// ============================================================
// POST /api/hermes/deals/<id>/review — Imran checks a deal Hermes
// filed: { verdict: 'right' } | { verdict: 'not_deal' } |
// { verdict: 'move', kind: 'rent'|'sale', stage: '<stage name>' }.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { checkInput, reviewDeal } from '@/lib/hermes/deal-review';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: 'Bad deal id' }, { status: 400 });
    const input = checkInput(await request.json().catch(() => null));
    if (!input) return NextResponse.json({ error: 'Bad answer' }, { status: 400 });
    const r = await reviewDeal(supabaseAdmin(), accountId, id, input);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
