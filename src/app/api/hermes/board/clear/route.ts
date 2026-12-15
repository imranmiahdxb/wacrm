// POST /api/hermes/board/clear — { contact_id, hide?: true }: off Reply Now (handled), or hide a personal chat for good.
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { clearReply } from '@/lib/hermes/board-actions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent');
    const b = (await request.json().catch(() => null)) as { contact_id?: string; hide?: boolean } | null;
    if (!b?.contact_id || !UUID.test(b.contact_id)) return NextResponse.json({ error: 'contact_id is required' }, { status: 400 });
    const db = supabaseAdmin();
    await clearReply(db, accountId, b.contact_id);
    if (b.hide) await db.from('contacts').update({ ignored: true }).eq('account_id', accountId).eq('id', b.contact_id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
