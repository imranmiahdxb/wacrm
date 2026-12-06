// ============================================================
// POST /api/hermes/webhook — wacrm's own outbound webhook, pointed
// back at this app, drives the WhatsApp assistant.
//
// Setup: register this URL with POST /api/v1/webhooks for the
// `message.received` event, then put the returned signing secret in
// HERMES_WEBHOOK_SECRET. Every delivery is signature-checked and
// de-duplicated.
//
//  - From the operator (Imran's own number): commands, notes, and
//    WhatsApp chat exports to learn his writing style.
//  - From anyone else while cover mode is on: replied to as Imran.
//  - When cover mode has expired: Imran gets the hand-back summary.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { handleHermesInbound } from '@/lib/hermes/inbound';

interface Delivery {
  id?: string;
  event?: string;
  account_id?: string;
  data?: {
    conversation_id?: string;
    contact_id?: string;
    whatsapp_message_id?: string;
    content_type?: string;
    text?: string;
  };
}

export async function POST(request: Request) {
  const secret = process.env.HERMES_WEBHOOK_SECRET;
  if (!secret)
    return NextResponse.json({ error: 'not configured' }, { status: 503 });

  const raw = await request.text();
  const header = request.headers.get('x-wacrm-signature') ?? '';
  if (
    !verifySignatureHeader(header, raw, secret, Math.floor(Date.now() / 1000))
  ) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }

  let delivery: Delivery;
  try {
    delivery = JSON.parse(raw) as Delivery;
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  const d = delivery.data;
  if (
    delivery.event !== 'message.received' ||
    !delivery.id ||
    !delivery.account_id ||
    !d?.contact_id ||
    !d.conversation_id
  ) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const db = supabaseAdmin();
  const accountId = delivery.account_id;

  // De-duplicate: the first insert wins; a repeat delivery is a no-op.
  const { error: dupErr } = await db
    .from('hermes_processed_events')
    .insert({ event_id: delivery.id, account_id: accountId });
  if (dupErr) return NextResponse.json({ ok: true, duplicate: true });

  try {
    await handleHermesInbound(db, accountId, {
      ...d,
      conversation_id: d.conversation_id,
      contact_id: d.contact_id,
    });
  } catch (err) {
    console.error('[hermes/webhook] failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
