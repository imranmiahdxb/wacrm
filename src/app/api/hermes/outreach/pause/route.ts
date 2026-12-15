// POST /api/hermes/outreach/pause — { paused: boolean }
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { setPaused } from '@/lib/hermes/outreach';

export async function POST(request: Request) {
  try {
    const { accountId } = await requireRole('agent');
    const b = (await request.json().catch(() => null)) as { paused?: boolean } | null;
    await setPaused(supabaseAdmin(), accountId, Boolean(b?.paused));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
