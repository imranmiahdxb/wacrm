// GET /api/hermes/board — the Money Board: five columns and the cash / pipeline strip.
import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { boardTimings, loadBoard } from '@/lib/hermes/board';

export async function GET() {
  try {
    const t0 = Date.now();
    const { accountId } = await requireRole('agent');
    const t1 = Date.now();
    const board = await loadBoard(supabaseAdmin(), accountId);
    return NextResponse.json(board, { headers: { 'Server-Timing': `auth;dur=${t1 - t0}, board;dur=${Date.now() - t1}, q1;dur=${boardTimings.first}, q2;dur=${boardTimings.second}` } });
  } catch (err) {
    return toErrorResponse(err);
  }
}
