// GET /api/hermes/board — the Money Board: five columns and the cash / pipeline strip.
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { loadBoard } from '@/lib/hermes/board';

export async function GET() {
  try {
    const { accountId } = await requireRole('agent');
    return NextResponse.json(await loadBoard(supabaseAdmin(), accountId));
  } catch (err) {
    return toErrorResponse(err);
  }
}
