// POST /api/hermes/board/move — { card_id, to, from?, amount?, paid_at? }
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { COLUMNS, type BoardColumn } from '@/lib/hermes/board';
import { BoardError, moveCard } from '@/lib/hermes/board-actions';

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent');
    const b = (await request.json().catch(() => null)) as { card_id?: string; to?: string; from?: string; amount?: number; paid_at?: string } | null;
    if (!b?.card_id || !COLUMNS.includes(b.to as BoardColumn)) return NextResponse.json({ error: 'card_id and to are required' }, { status: 400 });
    const r = await moveCard(supabaseAdmin(), accountId, {
      cardId: b.card_id, to: b.to as BoardColumn, from: COLUMNS.includes(b.from as BoardColumn) ? (b.from as BoardColumn) : null,
      amount: b.amount ?? null, paidAt: b.paid_at ?? null,
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    if (err instanceof BoardError) return NextResponse.json({ error: err.message }, { status: err.status });
    return toErrorResponse(err);
  }
}
