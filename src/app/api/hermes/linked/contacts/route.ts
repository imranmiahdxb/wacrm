// ============================================================
// POST /api/hermes/linked/contacts — saved contact names from his
// phone (shared by WhatsApp with the linked reader). Kept in his
// address book table; any chat with that number shows his name for
// them, now and for chats that start later. Signed like the other
// reader routes. Body: { account_id, contacts: [{ phone, name }] }.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { cleanBook } from '@/lib/hermes/address-book';

const MAX_BYTES = 1_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; contacts?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  const rows = cleanBook(body.contacts).map((c) => ({ account_id: body.account_id, ...c, updated_at: new Date().toISOString() }));
  if (!rows.length) return NextResponse.json({ ok: true, saved: 0 });
  // The trigger on address_book names the matching contacts.
  const { error } = await supabaseAdmin().from('address_book').upsert(rows, { onConflict: 'account_id,phone' });
  if (error) {
    console.error('[hermes/contacts] failed:', error.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true, saved: rows.length });
}
