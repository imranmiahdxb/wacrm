// ============================================================
// POST /api/hermes/webhook — wacrm's own outbound webhook, pointed
// back at this app, drives the WhatsApp assistant.
//
// Setup: register this URL with POST /api/v1/webhooks for the
// `message.received` event, then put the returned signing secret in
// HERMES_WEBHOOK_SECRET. Every delivery is signature-checked and
// de-duplicated. Only messages from the account's operator_phone
// (Imran's own number) are handled here; client chats are untouched.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { handleOperatorMessage, loadSettings, samePhone } from '@/lib/hermes/assistant';

interface Delivery {
  id?: string;
  event?: string;
  account_id?: string;
  data?: { conversation_id?: string; contact_id?: string; content_type?: string; text?: string };
}

export async function POST(request: Request) {
  const secret = process.env.HERMES_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: 'not configured' }, { status: 503 });

  const raw = await request.text();
  const header = request.headers.get('x-wacrm-signature') ?? '';
  if (!verifySignatureHeader(header, raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }

  let delivery: Delivery;
  try {
    delivery = JSON.parse(raw) as Delivery;
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (delivery.event !== 'message.received' || !delivery.id || !delivery.account_id || !delivery.data?.contact_id || !delivery.data.conversation_id) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const db = supabaseAdmin();
  const accountId = delivery.account_id;

  // De-duplicate: the first insert wins; a repeat delivery is a no-op.
  const { error: dupErr } = await db.from('hermes_processed_events').insert({ event_id: delivery.id, account_id: accountId });
  if (dupErr) return NextResponse.json({ ok: true, duplicate: true });

  const [{ data: contact }, settings] = await Promise.all([
    db.from('contacts').select('phone').eq('account_id', accountId).eq('id', delivery.data.contact_id).maybeSingle(),
    loadSettings(db, accountId),
  ]);
  if (!samePhone(contact?.phone, settings.operator_phone)) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  if (delivery.data.content_type !== 'text' || !delivery.data.text?.trim()) {
    // Voice notes need transcription (not built yet): ask for text for now.
    const { sendMessageToConversation } = await import('@/lib/whatsapp/send-message');
    await sendMessageToConversation(db, accountId, {
      conversationId: delivery.data.conversation_id,
      messageType: 'text',
      contentText: "I can only read text for now. Type it, or use your keyboard's dictation.",
    });
    return NextResponse.json({ ok: true });
  }

  try {
    await handleOperatorMessage(db, accountId, delivery.data.conversation_id, delivery.data.text);
  } catch (err) {
    console.error('[hermes/webhook] operator message failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
