// ============================================================
// POST /api/hermes/contacts/<id>/summary — rewrite this client's AI
// notes now (the "Refresh" button on the client panel).
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { refreshNotes } from '@/lib/hermes/assistant-control';

export const maxDuration = 60;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const r = await refreshNotes(supabaseAdmin(), accountId, id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ summary: r.summary, updated_at: new Date().toISOString() });
  } catch (err) {
    return toErrorResponse(err);
  }
}
