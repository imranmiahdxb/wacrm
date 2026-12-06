// ============================================================
// POST /api/google/calendar/sync — sync now (after a to-do changes in
// the CRM, and the "Sync now" button). Quietly does nothing when Google
// Calendar isn't connected.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { syncCalendar } from '@/lib/google/calendar';

export const maxDuration = 60;

export async function POST() {
  try {
    const { accountId } = await requireRole('agent');
    const r = await syncCalendar(supabaseAdmin(), accountId);
    return NextResponse.json({ ok: true, ...(r ?? {}) });
  } catch (err) {
    return toErrorResponse(err);
  }
}
