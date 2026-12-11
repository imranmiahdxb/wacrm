// ============================================================
// /api/hermes/ai-keys — keys for outside AIs to read Hermes over MCP.
//   POST { label }  → { key } (shown once; only its hash is kept)
//   DELETE ?id=     → the key stops working
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { newKey } from '@/lib/hermes/mcp';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const body = (await request.json().catch(() => ({}))) as { label?: string };
    const label = (typeof body.label === 'string' && body.label.trim() ? body.label.trim() : 'AI').slice(0, 40);
    const k = newKey();
    const { error } = await supabaseAdmin().from('ai_keys').insert({ account_id: accountId, label, key_hash: k.hash, key_prefix: k.prefix });
    if (error) return NextResponse.json({ error: 'Could not make a key' }, { status: 500 });
    return NextResponse.json({ key: k.key });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const { accountId } = await requireRole('admin');
    const id = new URL(request.url).searchParams.get('id') ?? '';
    if (!UUID.test(id)) return NextResponse.json({ error: 'Bad id' }, { status: 400 });
    await supabaseAdmin().from('ai_keys').update({ revoked_at: new Date().toISOString() }).eq('account_id', accountId).eq('id', id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
