// ============================================================
// PATCH /api/hermes/towers/<id> — Imran corrects a tower:
//   { area: '<area>' }            move it to another area
//   { merge_into: '<tower id>' }  it's the same building as another:
//                                 its units and spellings move there
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { AREAS } from '@/lib/hermes/towers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: 'Bad tower id' }, { status: 400 });
    const body = (await request.json().catch(() => null)) as { area?: string; merge_into?: string } | null;
    const db = supabaseAdmin();
    const { data: tower } = await db.from('towers').select('id, name, aliases').eq('account_id', accountId).eq('id', id).maybeSingle();
    if (!tower) return NextResponse.json({ error: 'Tower not found' }, { status: 404 });

    if (body?.area) {
      if (!(AREAS as readonly string[]).includes(body.area)) return NextResponse.json({ error: 'Unknown area' }, { status: 400 });
      await db.from('towers').update({ area: body.area, set_by: 'imran' }).eq('id', id);
      return NextResponse.json({ ok: true });
    }
    if (body?.merge_into && UUID.test(body.merge_into) && body.merge_into !== id) {
      const { data: into } = await db.from('towers').select('id, aliases').eq('account_id', accountId).eq('id', body.merge_into).maybeSingle();
      if (!into) return NextResponse.json({ error: 'Tower not found' }, { status: 404 });
      const aliases = [...new Set([...(into.aliases as string[]), tower.name as string, ...(tower.aliases as string[])])];
      await db.from('towers').update({ aliases, set_by: 'imran' }).eq('id', into.id);
      await db.from('units').update({ tower_id: into.id }).eq('account_id', accountId).eq('tower_id', id);
      await db.from('towers').delete().eq('id', id);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Nothing to change' }, { status: 400 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
