// ============================================================
// POST /api/hermes/contacts/<id>/type — Imran says who this is:
// { type: 'owner'|'tenant'|'buyer'|'investor'|'agent'|'other' }.
// Hermes never changes a type he set, and his "Who is …?" question
// for this person is answered.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';

const TYPES = new Set(['owner', 'tenant', 'buyer', 'investor', 'agent', 'other']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { type?: string } | null;
    if (!UUID.test(id) || !body?.type || !TYPES.has(body.type)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const db = supabaseAdmin();
    const now = new Date().toISOString();
    const { data, error } = await db.from('contacts')
      .update({ contact_type: body.type, auto_sorted_at: now, updated_at: now })
      .eq('account_id', accountId).eq('id', id).select('id').maybeSingle();
    if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    await db.from('tasks').update({ status: 'done', completed_at: now })
      .eq('account_id', accountId).eq('contact_id', id).eq('status', 'open').eq('type', 'approval').like('title', 'Who is%');
    return NextResponse.json({ ok: true, type: body.type });
  } catch (err) {
    return toErrorResponse(err);
  }
}
