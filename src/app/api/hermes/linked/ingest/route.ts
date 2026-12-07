// ============================================================
// POST /api/hermes/linked/ingest — one-to-one chats from the read-only
// WhatsApp reader (group-listener/ with READ_CHATS=on), signed with
// HERMES_GROUPS_SECRET using the same t=…,v1=… HMAC scheme as the
// group feed. Body: { account_id, own_phone, messages: LinkedChatMessage[] }.
// Nothing is ever sent back to WhatsApp from here.
// ============================================================

import { after, NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { cleanLinkedMessages, ingestLinkedMessages } from '@/lib/hermes/linked-ingest';
import { triageRecent } from '@/lib/hermes/triage';

export const maxDuration = 60;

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
  let body: { account_id?: string; own_phone?: string; messages?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) {
    return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  }
  const messages = cleanLinkedMessages(body.messages, 100);
  try {
    const result = await ingestLinkedMessages(
      supabaseAdmin(),
      body.account_id,
      messages,
      typeof body.own_phone === 'string' ? body.own_phone : null,
    );
    // Right after answering the reader: sort new people and file deals/viewings from what just came in.
    if (result.outgoing > 0 || result.received > 0) {
      const accountId = body.account_id;
      after(() => triageRecent(supabaseAdmin(), accountId).catch((e) => console.error('[hermes/linked] triage failed:', e)));
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[hermes/linked] ingest failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
