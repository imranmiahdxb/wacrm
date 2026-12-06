// ============================================================
// GET /api/google/calendar/connect — send Imran to Google to allow the
// CRM's calendar. A random state in a short-lived cookie ties Google's
// answer back to this browser.
// ============================================================

import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { googleAuthUrl, googleConfigured } from '@/lib/google/calendar';

export async function GET(request: Request) {
  try {
    await requireRole('agent');
    const origin = new URL(request.url).origin;
    if (!googleConfigured()) return NextResponse.redirect(`${origin}/calendar?google=not_set_up`);
    const state = randomBytes(24).toString('hex');
    const res = NextResponse.redirect(googleAuthUrl(state, `${origin}/api/google/calendar/callback`));
    res.cookies.set('gcal_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/google/calendar', maxAge: 600 });
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
