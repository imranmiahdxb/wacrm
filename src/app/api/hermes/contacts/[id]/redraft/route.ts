// ============================================================
// POST /api/hermes/contacts/<id>/redraft — write this client's reply
// draft again, from the whole chat and fresh notes (the "Redraft"
// button on the Send list). Drafts only: nothing is sent.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadSettings } from '@/lib/hermes/assistant';
import { refreshClientSummary } from '@/lib/hermes/client-summary';
import { handleCoverMessage } from '@/lib/hermes/cover';

export const maxDuration = 60;

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId } = await requireRole('agent');
    const { id } = await params;
    const db = supabaseAdmin();
    const { data: conv } = await db
      .from('conversations').select('id').eq('account_id', accountId).eq('contact_id', id)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
    if (!conv) return NextResponse.json({ error: 'No conversation with this client yet' }, { status: 404 });
    const { data: last } = await db
      .from('messages').select('content_text').eq('conversation_id', conv.id).eq('sender_type', 'customer')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!last?.content_text) return NextResponse.json({ error: 'Nothing from them to reply to' }, { status: 400 });
    const settings = await loadSettings(db, accountId);
    await refreshClientSummary(db, accountId, id, conv.id as string, {
      operatorName: settings.operator_name, timezone: settings.timezone, force: true,
    });
    // Draft only, whatever the sending switch says.
    await handleCoverMessage(db, accountId, settings, conv.id as string, id, last.content_text as string, { pipelineOnly: false, draftOnly: true });
    const { data: draft } = await db
      .from('tasks').select('draft_message').eq('account_id', accountId).eq('contact_id', id)
      .eq('type', 'whatsapp').eq('source', 'assistant').eq('status', 'open').limit(1).maybeSingle();
    return NextResponse.json({ draft: draft?.draft_message ?? null });
  } catch (err) {
    return toErrorResponse(err);
  }
}
