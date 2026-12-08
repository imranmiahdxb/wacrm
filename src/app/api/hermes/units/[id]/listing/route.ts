// POST /api/hermes/units/<id>/listing — { tick: 'title_deed'|'owner_id'|'form_a'|'photos'|'price'|'availability' } or { live: true }.

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { ITEMS, updateListing, type Item } from '@/lib/hermes/listing-desk';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const body = (await request.json().catch(() => null)) as { tick?: unknown; live?: unknown } | null;
    const tick = typeof body?.tick === 'string' && (ITEMS as readonly string[]).includes(body.tick) ? (body.tick as Item) : undefined;
    const live = body?.live === true;
    if (!UUID.test(id) || (!tick && !live)) return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    const r = await updateListing(supabaseAdmin(), accountId, id, { tick, live });
    if (!r.ok) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return NextResponse.json(r);
  } catch (err) {
    return toErrorResponse(err);
  }
}
