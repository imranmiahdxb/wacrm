// ============================================================
// GET /api/hermes/cron — daily follow-up sweep + morning nudge.
//
// Call once a day (e.g. 08:30 Dubai) with header
// `x-cron-secret: <HERMES_CRON_SECRET>`. For every account with
// assistant settings it drafts chase tasks for silent pipeline
// contacts, then tells the operator how many things are due.
// ============================================================

import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { runFollowupSweep } from '@/lib/hermes/followup';

function authorized(request: Request): boolean {
  const expected = process.env.HERMES_CRON_SECRET ?? '';
  const supplied = request.headers.get('x-cron-secret') ?? '';
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return expected.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const db = supabaseAdmin();
  const { data: accounts, error } = await db
    .from('assistant_settings')
    .select('account_id, operator_name, timezone, operator_conversation_id')
    .limit(100);
  if (error) return NextResponse.json({ error: 'failed to load settings' }, { status: 500 });

  const results: Array<{ account_id: string; chases: number; due: number }> = [];
  for (const a of accounts ?? []) {
    try {
      const chases = await runFollowupSweep(db, a.account_id, a.operator_name ?? 'Imran', a.timezone ?? 'Asia/Dubai');
      const { count } = await db
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('account_id', a.account_id)
        .eq('status', 'open')
        .lte('due_at', new Date().toISOString());
      const { data: missed } = await db
        .from('group_posts')
        .select('kind, matches')
        .eq('account_id', a.account_id)
        .is('alerted_at', null)
        .gte('posted_at', new Date(Date.now() - 24 * 3600_000).toISOString())
        .limit(500);
      const marketHits = (missed ?? []).filter(
        (p) => p.kind === 'distress_sale' || (Array.isArray(p.matches) && p.matches.length > 0),
      ).length;
      results.push({ account_id: a.account_id, chases, due: count ?? 0 });
      if (a.operator_conversation_id && ((count ?? 0) > 0 || marketHits > 0)) {
        try {
          await sendMessageToConversation(db, a.account_id, {
            conversationId: a.operator_conversation_id,
            messageType: 'text',
            contentText:
              `Morning. ${count} things due today${chases ? `, including ${chases} follow-ups I've drafted` : ''}.` +
              (marketHits ? ` ${marketHits} deals or matches from your groups overnight are in the Market feed.` : '') +
              ' Say "next" when you\'re ready.',
          });
        } catch {
          // Outside WhatsApp's 24-hour window the nudge can't be sent as text; the tasks are still waiting.
        }
      }
    } catch (err) {
      console.error('[hermes/cron] account failed:', a.account_id, (err as Error).message);
    }
  }
  return NextResponse.json({ ok: true, results });
}
