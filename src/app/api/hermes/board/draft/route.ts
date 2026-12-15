// POST /api/hermes/board/draft — { contact_id }: Hermes writes a reply draft from the chat. Nothing is sent.
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { redraftReply } from '@/lib/hermes/assistant-control';

export const maxDuration = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent');
    const b = (await request.json().catch(() => null)) as { contact_id?: string } | null;
    if (!b?.contact_id || !UUID.test(b.contact_id)) return NextResponse.json({ error: 'contact_id is required' }, { status: 400 });
    const r = await redraftReply(supabaseAdmin(), accountId, b.contact_id);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ task_id: r.task_id, draft: r.draft });
  } catch (err) {
    return toErrorResponse(err);
  }
}
