// ============================================================
// GET /api/google/calendar/callback — Google sends Imran back here.
// Checks the state, swaps the code for a refresh token (stored
// encrypted), creates the "Hermes CRM" calendar, and runs a first sync.
// ============================================================

import { NextResponse, type NextRequest } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import {
  accessTokenFrom, createCrmCalendar, emailFromIdToken, exchangeCode, saveLink, syncCalendar,
} from '@/lib/google/calendar';

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const back = (status: string) => {
    const res = NextResponse.redirect(`${origin}/calendar?google=${status}`);
    res.cookies.delete({ name: 'gcal_state', path: '/api/google/calendar' });
    return res;
  };
  try {
    const { accountId, userId } = await requireRole('agent');
    const p = request.nextUrl.searchParams;
    if (p.get('error')) return back('cancelled');
    const state = p.get('state');
    const code = p.get('code');
    if (!state || !code || state !== request.cookies.get('gcal_state')?.value) return back('expired');

    const tokens = await exchangeCode(code, `${origin}/api/google/calendar/callback`);
    if (!tokens.refresh_token) return back('no_offline');
    const granted = String((tokens as { scope?: string }).scope ?? '');
    if (granted && !granted.includes('calendar.app.created')) return back('missing_permission');

    const db = supabaseAdmin();
    const { data: s } = await db.from('assistant_settings').select('timezone').eq('account_id', accountId).maybeSingle();
    const access = await accessTokenFrom(tokens.refresh_token);
    // Reuse the CRM calendar if this account connected before and it still exists.
    const { data: old } = await db.from('google_calendar_links').select('calendar_id').eq('account_id', accountId).maybeSingle();
    let calendarId = (old?.calendar_id as string | undefined) ?? null;
    if (calendarId) {
      const r = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`, { headers: { Authorization: `Bearer ${access}` } });
      if (!r.ok) calendarId = null;
    }
    if (!calendarId) {
      calendarId = await createCrmCalendar(access, (s?.timezone as string | undefined) ?? 'Asia/Dubai');
      await db.from('tasks').update({ gcal_event_id: null, gcal_hash: null }).eq('account_id', accountId).not('gcal_event_id', 'is', null);
    }
    await saveLink(db, accountId, { refreshToken: tokens.refresh_token, email: emailFromIdToken(tokens.id_token), calendarId, userId });
    await syncCalendar(db, accountId).catch((e) => console.error('[gcal] first sync failed:', e));
    return back('connected');
  } catch (err) {
    console.error('[gcal] callback failed:', err);
    if (err instanceof Error && /Unauthorized|Forbidden|role/i.test(err.name + err.message)) return toErrorResponse(err);
    return back('failed');
  }
}
