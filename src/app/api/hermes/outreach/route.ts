// GET /api/hermes/outreach — today's owner outreach batch (built on first look each day).
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadOutreachDay } from '@/lib/hermes/outreach';

export async function GET() {
  try {
    const { accountId } = await requireRole('agent');
    return NextResponse.json(await loadOutreachDay(supabaseAdmin(), accountId));
  } catch (err) {
    return toErrorResponse(err);
  }
}
