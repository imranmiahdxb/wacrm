// ============================================================
// POST /api/hermes/contacts/<id>/redraft — write this client's reply
// draft again, from the whole chat and fresh notes (the "Redraft"
// button on the Send list). Drafts only: nothing is sent.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { redraftReply } from '@/lib/hermes/assistant-control';

export const maxDuration = 60;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const r = await redraftReply(supabaseAdmin(), accountId, id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ draft: r.draft });
  } catch (err) {
    return toErrorResponse(err);
  }
}
