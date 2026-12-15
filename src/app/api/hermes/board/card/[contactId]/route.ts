// GET /api/hermes/board/card/<contactId> — the card's side panel.
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadCardDetail } from '@/lib/hermes/board-card';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ contactId: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { contactId } = await params;
    if (!UUID.test(contactId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const d = await loadCardDetail(supabaseAdmin(), accountId, contactId);
    return d ? NextResponse.json(d) : NextResponse.json({ error: 'Not found' }, { status: 404 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
