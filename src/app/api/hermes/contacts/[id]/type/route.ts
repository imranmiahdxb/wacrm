// ============================================================
// POST /api/hermes/contacts/<id>/type — Imran says who this is:
// { type: 'owner'|'tenant'|'buyer'|'investor'|'agent'|'other'|'ignore' }.
// 'ignore' (adverts, bots, spam): kept as personal, never messaged, and
// Hermes makes no jobs for them again.
// Hermes never changes a type he set, and his "Who is …?" question
// for this person is answered.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { recordLesson } from '@/lib/hermes/type-lessons';

const TYPES = new Set(['owner', 'tenant', 'buyer', 'investor', 'agent', 'other', 'ignore']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { type?: string } | null;
    if (!UUID.test(id) || !body?.type || !TYPES.has(body.type)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const db = supabaseAdmin();
    const now = new Date().toISOString();
    const ignore = body.type === 'ignore';
    const { data: before } = await db.from('contacts').select('contact_type, type_source').eq('account_id', accountId).eq('id', id).maybeSingle();
    const { data, error } = await db.from('contacts')
      .update({
        contact_type: ignore ? 'other' : body.type, auto_sorted_at: now, updated_at: now, type_source: 'imran', type_recheck: false,
        ...(ignore ? { ignored: true, do_not_contact: true, not_a_deal: true } : { ignored: false }),
      })
      .eq('account_id', accountId).eq('id', id).select('id').maybeSingle();
    if (error) return NextResponse.json({ error: 'Could not save' }, { status: 500 });
    if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (ignore) {
      // Every open job for them goes.
      await db.from('tasks').update({ status: 'cancelled', completed_at: now }).eq('account_id', accountId).eq('contact_id', id).eq('status', 'open');
    } else {
      await db.from('tasks').update({ status: 'done', completed_at: now })
        .eq('account_id', accountId).eq('contact_id', id).eq('status', 'open').eq('type', 'approval').like('title', 'Who is%');
    }
    // Teach the sorter: his label, with a short excerpt of the chat (and what the AI had guessed).
    const { data: s } = await db.from('assistant_settings').select('operator_name').eq('account_id', accountId).maybeSingle();
    const aiGuess = before?.type_source === 'imran' ? null : ((before?.contact_type as string | null) ?? null);
    await recordLesson(db, accountId, id, ignore ? 'other' : body.type, aiGuess, (s?.operator_name as string | null) ?? 'Imran').catch((e) => console.error('[hermes/type] lesson:', e));
    return NextResponse.json({ ok: true, type: body.type });
  } catch (err) {
    return toErrorResponse(err);
  }
}
