// ============================================================
// GET /api/google/calendar/events?from=ISO&to=ISO — his calendar for
// the CRM's Calendar page: every calendar he shows in Google, plus the
// Hermes CRM one. Max 31 days per request.
// ============================================================

import { NextResponse, type NextRequest } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadDayEvents } from '@/lib/google/calendar';

export async function GET(request: NextRequest) {
  try {
    const { accountId } = await requireRole('viewer');
    const p = request.nextUrl.searchParams;
    const from = new Date(p.get('from') ?? Date.now());
    const to = new Date(p.get('to') ?? Date.now() + 7 * 86400_000);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > 31 * 86400_000) {
      return NextResponse.json({ error: 'Bad date range' }, { status: 400 });
    }
    return NextResponse.json(await loadDayEvents(supabaseAdmin(), accountId, from, to));
  } catch (err) {
    return toErrorResponse(err);
  }
}
