// ============================================================
// Chats from the read-only WhatsApp reader on Imran's iMac.
//
// The reader links to his main number like WhatsApp Desktop and
// forwards one-to-one chats here. It never sends anything. Here:
//  - a client's message runs through the same pipeline as a Meta
//    webhook (contact, conversation, inbox, Hermes drafts);
//  - a message Imran sent from his phone is saved to the thread, and
//    clears that person's reply draft from the Send list;
//  - a message to himself ("Message yourself") is an operator note or
//    command, handled as if he had texted Hermes.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  findOrCreateContact,
  findOrCreateConversation,
  processMessage,
  type WhatsAppMessage,
} from '@/lib/whatsapp/inbound-processor';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import { handleHermesInbound } from './inbound';
import { flagLeadCheck } from './lead-intel';
import { HOT_PREFIX } from './hot-alert';
import { closeAnsweredTasks } from './answered';
import { audienceOfType } from './style-audience';
import { DOC_LABEL, mediaUrlFor, type DocKind } from './linked-media';
import { cancelWaitingReplies } from './reply-outbox';

export interface LinkedChatMessage {
  /** WhatsApp message id. */
  id: string;
  /** The other person's number, digits only (Imran's own for "Message yourself"). */
  chat_phone: string;
  /** Sent by Imran from his phone. */
  from_me: boolean;
  /** "Message yourself" chat. */
  self: boolean;
  /** The other person's WhatsApp name, when they sent it. */
  push_name: string | null;
  /** text, image, video, document, audio, voice, sticker, location, contact, other */
  kind: string;
  text: string | null;
  sent_at: string;
  /** Photo, video, PDF or audio the reader uploaded to chat-media (path inside the bucket). */
  media_path?: string | null;
  media_mime?: string | null;
  file_name?: string | null;
  /** What a kept photo shows (title_deed, emirates_id…); set by the server, never by the reader. */
  doc_kind?: string | null;
}

const KINDS = new Set(['text', 'image', 'video', 'document', 'audio', 'voice', 'sticker', 'location', 'contact', 'other']);
const PLACEHOLDER: Record<string, string> = {
  image: '[photo]', video: '[video]', document: '[document]', audio: '[audio]', voice: '[voice note]',
  sticker: '[sticker]', location: '[location]', contact: '[contact card]', other: '[message]',
};

/** Validates and trims what the reader sent; drops anything malformed. */
export function cleanLinkedMessages(input: unknown, max = 200): LinkedChatMessage[] {
  if (!Array.isArray(input)) return [];
  const out: LinkedChatMessage[] = [];
  for (const m of input.slice(0, max)) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const phone = typeof r.chat_phone === 'string' ? r.chat_phone.replace(/\D/g, '') : '';
    if (typeof r.id !== 'string' || !r.id || phone.length < 8 || phone.length > 15) continue;
    if (typeof r.sent_at !== 'string' || Number.isNaN(Date.parse(r.sent_at))) continue;
    const kind = typeof r.kind === 'string' && KINDS.has(r.kind) ? r.kind : 'other';
    const text = typeof r.text === 'string' && r.text.trim() ? r.text.trim().slice(0, 4000) : null;
    out.push({
      id: r.id.slice(0, 128),
      chat_phone: phone,
      from_me: r.from_me === true,
      self: r.self === true,
      push_name: typeof r.push_name === 'string' && r.push_name.trim() ? r.push_name.trim().slice(0, 120) : null,
      kind,
      text,
      sent_at: new Date(r.sent_at).toISOString(),
      media_path: typeof r.media_path === 'string' && /^[0-9a-f-]{36}\/linked\/[A-Za-z0-9._-]{1,200}$/i.test(r.media_path) ? r.media_path : null,
      media_mime: typeof r.media_mime === 'string' ? r.media_mime.split(';')[0].trim().slice(0, 100) : null,
      file_name: typeof r.file_name === 'string' && r.file_name.trim() ? r.file_name.trim().slice(0, 200) : null,
    });
  }
  return out;
}

/** Shapes a reader message like a Meta webhook message so the shared pipeline can take it. */
export function toMetaMessage(m: LinkedChatMessage): { message: WhatsAppMessage; contact: { profile: { name?: string }; wa_id: string } } {
  const body = m.text ?? PLACEHOLDER[m.kind] ?? '[message]';
  return {
    // Captions and media arrive as text: the reader forwards no files.
    message: { id: m.id, from: m.chat_phone, timestamp: String(Math.floor(Date.parse(m.sent_at) / 1000)), type: 'text', text: { body } },
    contact: { profile: m.push_name ? { name: m.push_name } : {}, wa_id: m.chat_phone },
  };
}

export interface LinkedIngestResult {
  received: number;
  outgoing: number;
  notes: number;
  skipped: number;
}

async function ownerOf(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle();
  return (data?.owner_user_id as string | undefined) ?? null;
}

/**
 * Runs the shared pipeline, then hands the message to Hermes directly
 * (no wacrm webhook needed in this mode). Each message is handled once.
 */
async function receive(db: SupabaseClient, accountId: string, ownerId: string, m: LinkedChatMessage): Promise<void> {
  const { message, contact } = toMetaMessage(m.self ? { ...m, push_name: null } : m);
  await processMessage(message, contact, accountId, ownerId, '', false);
  const { error: dup } = await db.from('hermes_processed_events').insert({ event_id: `linked:${m.id}`, account_id: accountId });
  if (dup) return;
  const c = await findOrCreateContact(accountId, ownerId, {
    phone: normalizePhone(m.chat_phone), waUserId: null, waParentUserId: null, waUsername: null, name: '',
  });
  if (!c) return;
  const conv = await findOrCreateConversation(accountId, ownerId, c.contact.id);
  if (!conv) return;
  await handleHermesInbound(db, accountId, {
    conversation_id: conv.conversation.id,
    contact_id: c.contact.id,
    whatsapp_message_id: m.id,
    content_type: 'text',
    text: message.text?.body ?? null,
  });
}

/** Saves a message Imran sent from his phone, and clears his reply draft for that person. */
async function saveOwnMessage(db: SupabaseClient, accountId: string, ownerId: string, m: LinkedChatMessage): Promise<boolean> {
  const contactOutcome = await findOrCreateContact(accountId, ownerId, {
    phone: normalizePhone(m.chat_phone), waUserId: null, waParentUserId: null, waUsername: null, name: '',
  });
  if (!contactOutcome) return false;
  const conv = await findOrCreateConversation(accountId, ownerId, contactOutcome.contact.id);
  if (!conv) return false;
  const text = m.text ?? PLACEHOLDER[m.kind] ?? '[message]';
  // Sent from the CRM through the reader (his typed message or a cover reply)? Its bubble
  // already exists; this is just his phone's copy coming back, so don't add a second one.
  const since = new Date(Date.parse(m.sent_at) - 10 * 60_000).toISOString();
  const [{ data: byId }, { data: byText }] = await Promise.all([
    db.from('reply_outbox').select('id').eq('account_id', accountId).eq('wa_message_id', m.id).limit(1).maybeSingle(),
    db.from('reply_outbox').select('id').eq('account_id', accountId).eq('contact_id', contactOutcome.contact.id)
      .in('status', ['sending', 'sent']).eq('text', text).gte('claimed_at', since).limit(1).maybeSingle(),
  ]);
  const ours = byId ?? byText;
  if (ours) return false;
  const { data: inserted } = await db
    .from('messages')
    .upsert(
      {
        conversation_id: conv.conversation.id, sender_type: 'agent', content_type: 'text',
        content_text: text, message_id: m.id, status: 'sent', created_at: m.sent_at,
      },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    )
    .select('id');
  if (!inserted || inserted.length === 0) return false; // already saved
  await db
    .from('conversations')
    .update({ last_message_text: text, last_message_at: m.sent_at, updated_at: new Date().toISOString() })
    .eq('id', conv.conversation.id);
  // His own words keep teaching the style learner, tagged with who they went to.
  if (m.text && m.text.trim().length >= 2) {
    const { data: lastTheirs } = await db.from('messages').select('content_text')
      .eq('conversation_id', conv.conversation.id).eq('sender_type', 'customer').lt('created_at', m.sent_at)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    await db.from('style_examples').upsert({
      account_id: accountId, source: 'whatsapp-live', wa_id: m.id, chat_phone: m.chat_phone,
      context: (lastTheirs?.content_text as string | undefined)?.slice(-800) ?? null, reply: m.text.slice(0, 2000),
      is_opener: !lastTheirs, sent_at: m.sent_at,
      audience: audienceOfType((contactOutcome.contact as { contact_type?: string | null }).contact_type),
    }, { onConflict: 'account_id,wa_id', ignoreDuplicates: true });
  }
  // He replied himself: nothing of ours goes out to this person, and the draft is done.
  await cancelWaitingReplies(db, accountId, contactOutcome.contact.id, 'answered from the phone');
  // He often confirms a viewing or price himself: look at the chat on the next tick.
  await flagLeadCheck(db, accountId, contactOutcome.contact.id, m.text);
  await closeAnsweredTasks(db, accountId, contactOutcome.contact.id, m.sent_at);
  return true;
}

export async function ingestLinkedMessages(
  db: SupabaseClient,
  accountId: string,
  messages: LinkedChatMessage[],
  ownPhone: string | null,
): Promise<LinkedIngestResult> {
  const result: LinkedIngestResult = { received: 0, outgoing: 0, notes: 0, skipped: 0 };
  const ownerId = await ownerOf(db, accountId);
  if (!ownerId) return { ...result, skipped: messages.length };

  // The reader tells us his own number: it's who Hermes takes commands from.
  const own = ownPhone?.replace(/\D/g, '') ?? '';
  if (own.length >= 8) {
    const { data: s } = await db.from('assistant_settings').select('operator_phone').eq('account_id', accountId).maybeSingle();
    if (!s?.operator_phone) {
      await db.from('assistant_settings').upsert({ account_id: accountId, operator_phone: `+${own}` }, { onConflict: 'account_id' });
    }
  }

  for (const m of messages.sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at))) {
    try {
      if (m.self && (m.text ?? '').startsWith(HOT_PREFIX)) {
        // Our own hot-lead note to him coming back: not an instruction.
        result.skipped++;
        continue;
      } else if (m.self) {
        // "Message yourself": from his own number, so Hermes treats it as the operator.
        await receive(db, accountId, ownerId, m);
        result.notes++;
      } else if (m.from_me) {
        if (await saveOwnMessage(db, accountId, ownerId, m)) result.outgoing++;
        else result.skipped++;
      } else {
        await receive(db, accountId, ownerId, m);
        result.received++;
      }
      if (m.media_path) await attachMedia(db, accountId, m);
    } catch (err) {
      console.error('[hermes/linked] message failed:', m.id, (err as Error).message);
      result.skipped++;
    }
  }
  return result;
}

const MEDIA_TYPE: Record<string, string> = { image: 'image', video: 'video', document: 'document', audio: 'audio', voice: 'audio', sticker: 'image' };

/** Pure: the message's type and text once its file is stored. */
export function mediaFields(m: Pick<LinkedChatMessage, 'kind' | 'text' | 'file_name' | 'media_mime'>): { content_type: string; content_text: string | null } {
  const content_type = MEDIA_TYPE[m.kind] ?? (m.media_mime?.startsWith('image/') ? 'image' : m.media_mime?.startsWith('video/') ? 'video' : 'document');
  // A document's caption defaults to its file name; WhatsApp sends the name as the caption when there is none.
  const content_text = content_type === 'document' ? (m.text ?? m.file_name ?? null) : (m.text && m.text !== m.file_name ? m.text : null);
  return { content_type, content_text };
}

/** Points the saved message at the privately stored file, so the chat shows the document. */
async function attachMedia(db: SupabaseClient, accountId: string, m: LinkedChatMessage): Promise<void> {
  if (!m.media_path || !m.media_path.startsWith(`${accountId}/`)) return;
  const { content_type, content_text } = mediaFields(m);
  const docKind = m.doc_kind ?? (content_type === 'document' ? 'other_document' : null);
  const { data: rows } = await db.from('messages').select('id, conversation:conversations!inner(account_id)')
    .eq('message_id', m.id).eq('conversation.account_id', accountId).limit(2);
  for (const r of rows ?? []) {
    await db.from('messages').update({
      content_type,
      content_text: content_type === 'image' && docKind ? (content_text ?? DOC_LABEL[docKind as DocKind] ?? null) : content_text,
      media_url: mediaUrlFor(m.media_path), media_type: m.media_mime, doc_kind: docKind,
    }).eq('id', r.id);
  }
}

