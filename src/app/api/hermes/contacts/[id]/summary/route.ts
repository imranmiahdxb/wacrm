// ============================================================
// POST /api/hermes/contacts/<id>/summary — rewrite this client's AI
// notes now (the "Refresh" button on the client panel).
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { refreshClientSummary } from '@/lib/hermes/client-summary';

export const maxDuration = 60;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const db = supabaseAdmin();
    const [{ data: conv }, { data: s }] = await Promise.all([
      db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', id).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
      db.from('assistant_settings').select('operator_name, timezone').eq('account_id', accountId).maybeSingle(),
    ]);
    if (!conv) return NextResponse.json({ error: 'No conversation with this client yet' }, { status: 404 });
    const summary = await refreshClientSummary(db, accountId, id, conv.id as string, {
      operatorName: (s?.operator_name as string | undefined) ?? 'Imran',
      timezone: (s?.timezone as string | undefined) ?? 'Asia/Dubai',
      force: true,
    });
    if (!summary) return NextResponse.json({ error: 'Could not write notes (is the AI key set?)' }, { status: 502 });
    return NextResponse.json({ summary, updated_at: new Date().toISOString() });
  } catch (err) {
    return toErrorResponse(err);
  }
}
