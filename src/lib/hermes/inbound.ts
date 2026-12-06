// ============================================================
// What Hermes does with one inbound message, whichever way it arrived
// (Meta webhook via wacrm's own outbound webhook, or the read-only
// reader on the iMac):
//  - From the operator (Imran's own number): commands, notes, and
//    WhatsApp chat exports to learn his writing style.
//  - From a pipeline client: a drafted reply (read-only) or a reply
//    as Imran (cover mode with sending on).
//  - When cover mode has expired: Imran gets the hand-back summary.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { noteToOperator } from './outbox';
import { isReadOnly } from '@/lib/whatsapp/read-only';
import {
  endCover,
  handleOperatorMessage,
  loadSettings,
  samePhone,
  type Settings,
} from './assistant';
import { coverActive, handleCoverMessage } from './cover';
import { importStyleExport, MAX_EXPORT_BYTES } from './style-store';
import { autoSortContact } from './auto-sort';
import { refreshClientSummary } from './client-summary';
import { analyzeLead, extractPortalLinks, mightMatter } from './lead-intel';

export interface InboundEvent {
  conversation_id: string;
  contact_id: string;
  whatsapp_message_id?: string;
  content_type?: string;
  text?: string | null;
}

async function say(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  text: string
) {
  await noteToOperator(db, accountId, conversationId, text, 'reply');
}

/** Imports a chat export the operator sent as a document. Only our own storage URLs are fetched. */
async function importFromMessage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  waMessageId: string,
  s: Settings
) {
  const { data: msg } = await db
    .from('messages')
    .select('media_url, content_text')
    .eq('conversation_id', conversationId)
    .eq('message_id', waMessageId)
    .maybeSingle();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const url = msg?.media_url ?? '';
  if (
    !supabaseUrl ||
    !url.startsWith(`${supabaseUrl}/storage/v1/object/public/`)
  ) {
    await say(
      db,
      accountId,
      conversationId,
      "I couldn't open that file yet. Send it again in a minute."
    );
    return;
  }
  const res = await fetch(url, { redirect: 'error' });
  const len = Number(res.headers.get('content-length') ?? 0);
  if (!res.ok || len > MAX_EXPORT_BYTES) {
    await say(
      db,
      accountId,
      conversationId,
      "I couldn't read that file. Export the chat 'Without media' and send it again."
    );
    return;
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const source = (
    msg?.content_text ||
    url.split('/').pop() ||
    'WhatsApp export'
  ).slice(0, 200);
  try {
    const r = await importStyleExport(db, accountId, source, bytes, [
      s.operator_name,
    ]);
    await say(
      db,
      accountId,
      conversationId,
      r.pairs > 0
        ? `Learned ${r.pairs} of your replies from that chat. ${r.total} in total.`
        : `I couldn't find your messages in that file. Is your name in the chat "${s.operator_name}"? If not, tell me the name WhatsApp shows for you.`
    );
  } catch (err) {
    console.error(
      '[hermes/webhook] style import failed:',
      (err as Error).message
    );
    await say(
      db,
      accountId,
      conversationId,
      "That didn't look like a WhatsApp chat export. Use Export chat → Without media."
    );
  }
}

export async function handleHermesInbound(
  db: SupabaseClient,
  accountId: string,
  d: InboundEvent
): Promise<void> {
  const [{ data: contact }, settings] = await Promise.all([
    db
      .from('contacts')
      .select('phone')
      .eq('account_id', accountId)
      .eq('id', d.contact_id)
      .maybeSingle(),
    loadSettings(db, accountId),
  ]);
  const fromOperator = samePhone(contact?.phone, settings.operator_phone);

  // Cover window over: send the hand-back once.
  if (
    settings.cover_started_at &&
    !coverActive(settings.cover_until) &&
    settings.operator_conversation_id
  ) {
    const summary = await endCover(db, accountId, settings);
    await say(
      db,
      accountId,
      settings.operator_conversation_id,
      `Cover mode ended.\n\n${summary}`
    );
    settings.cover_started_at = null;
    settings.cover_until = null;
  }

  if (fromOperator) {
    if (d.content_type === 'document' && d.whatsapp_message_id) {
      await importFromMessage(
        db,
        accountId,
        d.conversation_id,
        d.whatsapp_message_id,
        settings
      );
    } else if (d.content_type === 'text' && d.text?.trim()) {
      await handleOperatorMessage(db, accountId, d.conversation_id, d.text);
    } else {
      await say(
        db,
        accountId,
        d.conversation_id,
        "I can only read text and chat exports for now. Type it, or use your keyboard's dictation."
      );
    }
    return;
  }

  // Work out who this is and file them, and bring their notes up to date, before anything is drafted.
  await autoSortContact(db, accountId, d.contact_id, d.conversation_id, {
    operatorName: settings.operator_name,
    timezone: settings.timezone,
  });
  await refreshClientSummary(db, accountId, d.contact_id, d.conversation_id, {
    operatorName: settings.operator_name,
    timezone: settings.timezone,
  });

  // Portal leads, viewings, budget and move-in: picked up as they're discussed.
  if (d.content_type === 'text' && d.text && (mightMatter(d.text) || extractPortalLinks(d.text).length)) {
    const { data: who } = await db.from('contacts').select('contact_type').eq('id', d.contact_id).maybeSingle();
    if (who?.contact_type !== 'other') {
      await analyzeLead(db, accountId, d.contact_id, d.conversation_id, {
        operatorName: settings.operator_name,
        timezone: settings.timezone,
      });
    }
  }

  if (d.content_type === 'text' && d.text?.trim()) {
    const covering = coverActive(settings.cover_until);
    // Read-only: every pipeline client's message gets a drafted reply on the Send list.
    if (covering || (isReadOnly() && settings.draft_replies)) {
      await handleCoverMessage(
        db,
        accountId,
        settings,
        d.conversation_id,
        d.contact_id,
        d.text,
        { pipelineOnly: !covering }
      );
    }
  }
}
