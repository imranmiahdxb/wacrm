// POST /api/hermes/outreach/<id> — { action: 'approve' | 'edit' | 'skip', message? }
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { approveRow, editRow, skipRow, OutreachError } from '@/lib/hermes/outreach';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    if (!UUID.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const b = (await request.json().catch(() => null)) as { action?: string; message?: string } | null;
    const db = supabaseAdmin();
    try {
      if (b?.action === 'approve') return NextResponse.json(await approveRow(db, accountId, id, b.message ?? null));
      if (b?.action === 'edit') { await editRow(db, accountId, id, String(b.message ?? '')); return NextResponse.json({ ok: true }); }
      if (b?.action === 'skip') { await skipRow(db, accountId, id); return NextResponse.json({ ok: true }); }
    } catch (e) {
      if (e instanceof OutreachError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
    return NextResponse.json({ error: 'action must be approve, edit or skip' }, { status: 400 });
  } catch (err) {
    return toErrorResponse(err);
  }
}
