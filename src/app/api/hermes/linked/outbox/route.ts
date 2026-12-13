// ============================================================
// POST /api/hermes/linked/outbox — the reader on Imran's Mac asks for
// cover-mode replies that are due, and reports what happened.
// Signed with HERMES_GROUPS_SECRET like the ingest routes.
//   { account_id, action: 'claim' }                → { replies: [...] }
//   { account_id, action: 'result', id, ok, wa_message_id?, error? }
//   { account_id, action: 'tick' }                 → background sorting and the daily sweep
//   { account_id, action: 'backfill' }             → the next chat to scroll back (or null)
// Every claim re-checks the switch, cover mode, hours, limits and the
// 24-hour reply rule, so nothing goes out that shouldn't.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { claimDueReplies, recordReplyResult } from '@/lib/hermes/reply-outbox';
import { runTick } from '@/lib/hermes/tick';
import { nextBackfillTarget } from '@/lib/hermes/backfill';

// The tick does a lot of AI work; it stops starting new steps after TICK_BUDGET_MS (150s).
export const maxDuration = 300;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > 20_000) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; action?: string; id?: string; ok?: boolean; wa_message_id?: string; error?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  const db = supabaseAdmin();
  try {
    if (body.action === 'claim') {
      return NextResponse.json({ replies: await claimDueReplies(db, body.account_id) });
    }
    if (body.action === 'backfill') {
      return NextResponse.json({ target: await nextBackfillTarget(db, body.account_id) });
    }
    if (body.action === 'tick') {
      return NextResponse.json({ ok: true, ...(await runTick(db, body.account_id)) });
    }
    if (body.action === 'result' && body.id && UUID.test(body.id)) {
      await recordReplyResult(db, body.account_id, {
        id: body.id,
        ok: body.ok === true,
        wa_message_id: typeof body.wa_message_id === 'string' ? body.wa_message_id.slice(0, 128) : null,
        error: typeof body.error === 'string' ? body.error.slice(0, 300) : null,
      });
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'unknown action' }, { status: 400 });
  } catch (err) {
    console.error('[hermes/outbox] failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
