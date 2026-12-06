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
import { noteToOperator } from '@/lib/hermes/outbox';
import { isReadOnly } from '@/lib/whatsapp/read-only';
import { endCover, handleOperatorMessage, loadSettings, samePhone, type Settings } from '@/lib/hermes/assistant';
import { coverActive, handleCoverMessage } from '@/lib/hermes/cover';
import { importStyleExport, MAX_EXPORT_BYTES } from '@/lib/hermes/style-store';
import type { SupabaseClient } from '@supabase/supabase-js';

interface Delivery {
  id?: string;
  event?: string;
  account_id?: string;
  data?: { conversation_id?: string; contact_id?: string; whatsapp_message_id?: string; content_type?: string; text?: string };
}

async function say(db: SupabaseClient, accountId: string, conversationId: string, text: string) {
  await noteToOperator(db, accountId, conversationId, text, 'reply');
}

/** Imports a chat export the operator sent as a document. Only our own storage URLs are fetched. */
async function importFromMessage(db: SupabaseClient, accountId: string, conversationId: string, waMessageId: string, s: Settings) {
  const { data: msg } = await db
    .from('messages')
    .select('media_url, content_text')
    .eq('conversation_id', conversationId)
    .eq('message_id', waMessageId)
    .maybeSingle();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const url = msg?.media_url ?? '';
  if (!supabaseUrl || !url.startsWith(`${supabaseUrl}/storage/v1/object/public/`)) {
    await say(db, accountId, conversationId, "I couldn't open that file yet. Send it again in a minute.");
    return;
  }
  const res = await fetch(url, { redirect: 'error' });
  const len = Number(res.headers.get('content-length') ?? 0);
  if (!res.ok || len > MAX_EXPORT_BYTES) {
    await say(db, accountId, conversationId, "I couldn't read that file. Export the chat 'Without media' and send it again.");
    return;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const source = (msg?.content_text || url.split('/').pop() || 'WhatsApp export').slice(0, 200);
  try {
    const r = await importStyleExport(db, accountId, source, bytes, [s.operator_name]);
    await say(
      db, accountId, conversationId,
      r.pairs > 0
        ? `Learned ${r.pairs} of your replies from that chat. ${r.total} in total.`
        : `I couldn't find your messages in that file. Is your name in the chat "${s.operator_name}"? If not, tell me the name WhatsApp shows for you.`,
    );
  } catch (err) {
    console.error('[hermes/webhook] style import failed:', (err as Error).message);
    await say(db, accountId, conversationId, "That didn't look like a WhatsApp chat export. Use Export chat → Without media.");
  }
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
  const d = delivery.data;
  if (delivery.event !== 'message.received' || !delivery.id || !delivery.account_id || !d?.contact_id || !d.conversation_id) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const db = supabaseAdmin();
  const accountId = delivery.account_id;

  // De-duplicate: the first insert wins; a repeat delivery is a no-op.
  const { error: dupErr } = await db.from('hermes_processed_events').insert({ event_id: delivery.id, account_id: accountId });
  if (dupErr) return NextResponse.json({ ok: true, duplicate: true });

  const [{ data: contact }, settings] = await Promise.all([
    db.from('contacts').select('phone').eq('account_id', accountId).eq('id', d.contact_id).maybeSingle(),
    loadSettings(db, accountId),
  ]);
  const fromOperator = samePhone(contact?.phone, settings.operator_phone);

  try {
    // Cover window over: send the hand-back once.
    if (settings.cover_started_at && !coverActive(settings.cover_until) && settings.operator_conversation_id) {
      const summary = await endCover(db, accountId, settings);
      await say(db, accountId, settings.operator_conversation_id, `Cover mode ended.\n\n${summary}`);
      settings.cover_started_at = null;
      settings.cover_until = null;
    }

    if (fromOperator) {
      if (d.content_type === 'document' && d.whatsapp_message_id) {
        await importFromMessage(db, accountId, d.conversation_id, d.whatsapp_message_id, settings);
      } else if (d.content_type === 'text' && d.text?.trim()) {
        await handleOperatorMessage(db, accountId, d.conversation_id, d.text);
      } else {
        await say(db, accountId, d.conversation_id, "I can only read text and chat exports for now. Type it, or use your keyboard's dictation.");
      }
      return NextResponse.json({ ok: true });
    }

    if (d.content_type === 'text' && d.text?.trim()) {
      const covering = coverActive(settings.cover_until);
      // Read-only: every pipeline client's message gets a drafted reply on the Send list.
      if (covering || (isReadOnly() && settings.draft_replies)) {
        await handleCoverMessage(db, accountId, settings, d.conversation_id, d.contact_id, d.text, { pipelineOnly: !covering });
      }
    }
  } catch (err) {
    console.error('[hermes/webhook] failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
