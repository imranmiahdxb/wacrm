// ============================================================
// Pure helpers for the reader: which messages to forward and how.
// No network, no WhatsApp calls, so they are easy to test.
// ============================================================

import type { WAMessage } from 'baileys';

/** Only messages from the last 15 minutes: never history. */
export const RECENT_MS = 15 * 60_000;

export interface ChatOut {
  id: string;
  chat_phone: string;
  from_me: boolean;
  self: boolean;
  push_name: string | null;
  kind: string;
  text: string | null;
  sent_at: string;
  /** Set once the photo, video or document is stored in the CRM. */
  media_path?: string | null;
  media_mime?: string | null;
  file_name?: string | null;
}

export interface GroupOut {
  id: string;
  group_id: string;
  group_name: string | null;
  sender_name: string | null;
  sender_phone: string | null;
  text: string;
  posted_at: string;
}

export type Classified = { type: 'chat'; message: ChatOut } | { type: 'group'; post: GroupOut } | { type: 'skip' };

export interface ClassifyOptions {
  /** Own number and LID, user part only. */
  ownJids: string[];
  readChats: boolean;
  groupIds: Set<string>;
  groupNames: Map<string, string>;
  ignore: Set<string>;
}

type Msg = NonNullable<WAMessage['message']>;

/** Unwraps disappearing, view-once and captioned-document envelopes. */
export function unwrap(m: Msg | null | undefined): Msg | null {
  let cur = m ?? null;
  for (let i = 0; i < 4 && cur; i++) {
    const inner =
      cur.ephemeralMessage?.message ??
      cur.viewOnceMessage?.message ??
      cur.viewOnceMessageV2?.message ??
      cur.documentWithCaptionMessage?.message;
    if (!inner) break;
    cur = inner;
  }
  return cur;
}

/** What kind of message this is, and its text or caption. Null for things that aren't messages (edits, deletes, reactions). */
export function contentOf(m: Msg | null): { kind: string; text: string | null } | null {
  if (!m) return null;
  if (m.protocolMessage || m.reactionMessage || m.senderKeyDistributionMessage && Object.keys(m).length === 1) return null;
  if (m.conversation) return { kind: 'text', text: m.conversation };
  if (m.extendedTextMessage) return { kind: 'text', text: m.extendedTextMessage.text ?? null };
  if (m.imageMessage) return { kind: 'image', text: m.imageMessage.caption ?? null };
  if (m.videoMessage) return { kind: 'video', text: m.videoMessage.caption ?? null };
  if (m.documentMessage) return { kind: 'document', text: m.documentMessage.caption ?? m.documentMessage.fileName ?? null };
  if (m.audioMessage) return { kind: m.audioMessage.ptt ? 'voice' : 'audio', text: null };
  if (m.stickerMessage) return { kind: 'sticker', text: null };
  if (m.locationMessage) return { kind: 'location', text: m.locationMessage.name ?? m.locationMessage.address ?? null };
  if (m.contactMessage) return { kind: 'contact', text: m.contactMessage.displayName ?? null };
  if (m.editedMessage || m.pollUpdateMessage || m.keepInChatMessage || m.pinInChatMessage) return null;
  return { kind: 'other', text: null };
}

const userOf = (jid: string | null | undefined) => (jid ?? '').split('@')[0].split(':')[0];

/** The phone-number form of a jid, preferring the PN alternative when WhatsApp addresses by LID. */
export function phoneOf(jid: string | null | undefined, alt: string | null | undefined): string | null {
  for (const j of [jid, alt]) {
    if (j && j.endsWith('@s.whatsapp.net')) {
      const digits = userOf(j).replace(/\D/g, '');
      if (digits.length >= 8 && digits.length <= 15) return digits;
    }
  }
  return null;
}

export function isRecent(msg: WAMessage, now: number): boolean {
  const ts = Number(msg.messageTimestamp ?? 0) * 1000;
  return ts > 0 && now - ts < RECENT_MS && ts - now < 5 * 60_000;
}

export function classify(msg: WAMessage, o: ClassifyOptions): Classified {
  const key = msg.key;
  const jid = key.remoteJid ?? '';
  if (!key.id || !jid || jid === 'status@broadcast' || jid.endsWith('@newsletter') || jid.endsWith('@broadcast')) return { type: 'skip' };
  const content = contentOf(unwrap(msg.message));
  if (!content) return { type: 'skip' };
  const sentAt = new Date(Number(msg.messageTimestamp ?? 0) * 1000).toISOString();

  if (jid.endsWith('@g.us')) {
    if (!o.groupIds.has(jid) || key.fromMe || !content.text?.trim()) return { type: 'skip' };
    const participant = (key as { participantAlt?: string }).participantAlt ?? key.participant ?? '';
    return {
      type: 'group',
      post: {
        id: key.id,
        group_id: jid,
        group_name: o.groupNames.get(jid) ?? null,
        sender_name: msg.pushName ?? null,
        sender_phone: phoneOf(participant, key.participant),
        text: content.text.trim().slice(0, 4000),
        posted_at: sentAt,
      },
    };
  }

  if (!o.readChats) return { type: 'skip' };
  if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) return { type: 'skip' };
  const self = o.ownJids.includes(userOf(jid));
  const phone = self ? (o.ownJids.map((j) => j.replace(/\D/g, '')).find((d) => d.length >= 8 && d.length <= 15) ?? null) : phoneOf(jid, (key as { remoteJidAlt?: string }).remoteJidAlt);
  if (!phone || o.ignore.has(phone)) return { type: 'skip' };
  return {
    type: 'chat',
    message: {
      id: key.id,
      chat_phone: phone,
      from_me: Boolean(key.fromMe),
      self,
      push_name: key.fromMe ? null : (msg.pushName ?? null),
      kind: content.kind,
      text: content.text?.trim() ? content.text.trim().slice(0, 4000) : null,
      sent_at: sentAt,
    },
  };
}

/** Disconnects that mean "stop and let a person look", never "reconnect". */
export function shouldStopFor(code: number | undefined, reasons: Record<string, number>): string | null {
  if (code === undefined) return null;
  if (code === reasons.loggedOut) return 'logged out from the phone';
  if (code === reasons.connectionReplaced) return 'another session replaced this one';
  if (code === reasons.forbidden) return 'WhatsApp refused the connection';
  if (code === reasons.badSession) return 'the saved session is damaged';
  if (code === reasons.multideviceMismatch) return 'linked-device mismatch';
  return null;
}
