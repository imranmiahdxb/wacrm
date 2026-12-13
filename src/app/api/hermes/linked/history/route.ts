// ============================================================
// POST /api/hermes/linked/history — chat history from the reader, in
// pieces: his replies become style examples, and each chat's recent
// messages are filed so they can be sorted. Signed like the other
// reader routes. Body: { account_id, chats: HistoryChat[] }.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { cleanHistory, ingestHistory } from '@/lib/hermes/history';

// A batch of missed history can be big (contacts, chats, style examples): give it room.
export const maxDuration = 300;

const MAX_BYTES = 4_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; chats?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  try {
    const result = await ingestHistory(supabaseAdmin(), body.account_id, cleanHistory(body.chats, 40));
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[hermes/history] failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
