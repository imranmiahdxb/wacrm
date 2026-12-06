// ============================================================
// POST /api/hermes/groups/ingest — receives broker-group messages from
// the read-only group listener (group-listener/), signed with
// HERMES_GROUPS_SECRET using the same t=…,v1=… HMAC scheme as wacrm's
// own webhooks. Body: { account_id, messages: IncomingGroupMessage[] }.
// Only groups listed in assistant_settings.monitored_groups are kept.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { ingestGroupMessages, type IncomingGroupMessage } from '@/lib/hermes/market-store';

const MAX_BYTES = 2_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; messages?: IncomingGroupMessage[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id) || !Array.isArray(body.messages)) {
    return NextResponse.json({ error: 'account_id and messages are required' }, { status: 400 });
  }
  const messages = body.messages
    .filter((m) => m && typeof m.id === 'string' && typeof m.group_id === 'string' && typeof m.text === 'string' && !Number.isNaN(Date.parse(m.posted_at)))
    .slice(0, 200);
  try {
    const result = await ingestGroupMessages(supabaseAdmin(), body.account_id, messages);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[hermes/groups] ingest failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
