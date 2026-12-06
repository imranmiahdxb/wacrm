// ============================================================
// GET    /api/google/calendar — is Google Calendar connected, as whom,
//                               last sync and any problem.
// DELETE /api/google/calendar — disconnect: revoke the CRM's access and
//                               forget the link. The "Hermes CRM"
//                               calendar stays in Google for him to keep
//                               or delete.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { googleConfigured, revokeToken } from '@/lib/google/calendar';
import { decrypt } from '@/lib/whatsapp/encryption';

export async function GET() {
  try {
    const { accountId } = await requireRole('viewer');
    const { data } = await supabaseAdmin()
      .from('google_calendar_links').select('google_email, connected_at, last_sync_at, last_error')
      .eq('account_id', accountId).maybeSingle();
    return NextResponse.json({ available: googleConfigured(), connected: Boolean(data), ...(data ?? {}) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE() {
  try {
    const { accountId } = await requireRole('agent');
    const db = supabaseAdmin();
    const { data } = await db.from('google_calendar_links').select('refresh_token').eq('account_id', accountId).maybeSingle();
    if (data?.refresh_token) {
      try { await revokeToken(decrypt(data.refresh_token as string)); } catch { /* already gone */ }
    }
    await db.from('google_calendar_links').delete().eq('account_id', accountId);
    await db.from('tasks').update({ gcal_event_id: null, gcal_hash: null }).eq('account_id', accountId).not('gcal_event_id', 'is', null);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
