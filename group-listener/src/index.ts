// ============================================================
// Hermes WhatsApp reader — reads; replies only when you switch it on.
//
// Links to Imran's WhatsApp as a linked device (it shows up as
// "WhatsApp on Mac" in Linked devices) and forwards to the CRM:
//   - one-to-one chats (READ_CHATS=on, the default): client messages,
//     what he sends from his phone, and his "Message yourself" notes;
//   - posts in the broker groups listed in GROUP_IDS.
//
// It is built to behave like a quiet WhatsApp Desktop:
//   - nothing sends except the sender loop, which only sends what the
//     CRM hands it: messages Imran types in the CRM inbox (as him, within
//     seconds), and cover-mode replies during cover mode, when the
//     "Cover mode can send" switch is on, in your hours, at your pace,
//     to people who wrote in the last 24 hours. With the switch off
//     (the default) it sends nothing at all;
//   - otherwise it never marks chats as read, never shows "online" or "typing",
//     never downloads media or looks up profiles. The chat history
//     WhatsApp hands over at link time is uploaded separately, only to
//     learn his style and sort old chats, never as new messages;
//   - one stable device; if WhatsApp logs it out or another session
//     replaces it, it stops instead of re-linking or fighting;
//   - reconnects slowly (backing off up to 10 minutes), so a network
//     blip can't turn into a burst of connections.
// An unofficial client still carries some risk to the number; the
// account owner has accepted that.
//
// Env:
//   CRM_URL               https://your-crm.example.com
//   ACCOUNT_ID            the wacrm account id
//   HERMES_GROUPS_SECRET  same value as the CRM's env var (32+ chars)
//   READ_CHATS            on (default) | off — forward one-to-one chats
//   GROUP_IDS             optional, comma-separated group ids (from --list-groups)
//   IGNORE_PHONES         optional, comma-separated numbers never forwarded (family, friends)
//   LINK_WITH             qr (default): scan a QR code | code: type a pairing code (needs PAIR_PHONE)
//   PAIR_PHONE            your WhatsApp number, only for LINK_WITH=code, e.g. 971585370247
//   SEND_REPLIES          on (default) | off — off blocks cover replies on this Mac whatever the CRM says
//
// First run:  npm install && npm run build && npm run list-groups
// Then:       npm start (keep it running, e.g. with pm2). Settings come from .env.
// ============================================================

import { isNetworkDown } from './net.js';
import { createHmac } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import makeWASocket, { Browsers, DisconnectReason, downloadMediaMessage, useMultiFileAuthState, type WAMessage } from 'baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { classify, isRecent, shouldStopFor, unwrap, type ChatOut, type Classified } from './classify.js';

const LIST_ONLY = process.argv.includes('--list-groups');
const FLUSH_MS = 10_000;
const MAX_BATCH = 100;
const MAX_QUEUE = 1000;

function env(name: string, required = !LIST_ONLY): string {
  const v = process.env[name]?.trim() ?? '';
  if (required && !v) throw new Error(`${name} is required`);
  return v;
}

const CRM_URL = env('CRM_URL').replace(/\/+$/, '');
const ACCOUNT_ID = env('ACCOUNT_ID');
const SECRET = env('HERMES_GROUPS_SECRET');
const READ_CHATS = (env('READ_CHATS', false) || 'on').toLowerCase() !== 'off';
const GROUP_IDS = new Set(env('GROUP_IDS', false).split(',').map((s) => s.trim()).filter(Boolean));
const IGNORE = new Set(env('IGNORE_PHONES', false).split(',').map((s) => s.replace(/\D/g, '')).filter(Boolean));
const PAIR_PHONE = env('PAIR_PHONE', false).replace(/\D/g, '');
// How to link the first time: a QR code to scan (default), or an 8-character code typed on the phone.
const LINK_WITH = (env('LINK_WITH', false) || 'qr').toLowerCase() === 'code' ? 'code' : 'qr';
// Cover-mode replies are switched on and off in the CRM. SEND_REPLIES=off here blocks them on this Mac too.
const SEND_REPLIES = (env('SEND_REPLIES', false) || 'on').toLowerCase() !== 'off';
const LOCAL_HOURLY_BRAKE = 10;
// His own typed messages from the CRM: a high brake, only to stop a runaway bug.
const LOCAL_MANUAL_BRAKE = 80;
// How often the CRM is asked for messages to send. His typed messages go out within this.
const REPLY_CHECK_MS = 10_000;
// Voice notes are downloaded (read-only) and sent to the CRM to be transcribed. TRANSCRIBE_VOICE=off turns it off.
const TRANSCRIBE_VOICE = (env('TRANSCRIBE_VOICE', false) || 'on').toLowerCase() !== 'off';
// Client documents from chats (PDFs, and photos of IDs/deeds) are kept privately so the CRM shows them. SAVE_MEDIA=off turns it off.
const SAVE_MEDIA = (env('SAVE_MEDIA', false) || 'on').toLowerCase() !== 'off';
const logger = pino({ level: 'warn' });

type GroupPost = Extract<Classified, { type: 'group' }>['post'];
type ChatMessage = Extract<Classified, { type: 'chat' }>['message'];

const groupQueue: GroupPost[] = [];
const chatQueue: ChatMessage[] = [];
const groupNames = new Map<string, string>();
let ownPhone = '';
let ownJids: string[] = [];
let attempts = 0;
let linkTries = 0;
const MAX_LINK_TRIES = 3;
// While linking, give up after this many closed connections rather than keep knocking.
const MAX_LINK_CONNECTS = 5;
let offlineTries = 0;

let connected = false;
let activeReplyTools: ReplyTools | null = null;
// For downloading voice notes: asks WhatsApp to refresh an expired media link, nothing else.
let mediaReupload: ((m: WAMessage) => Promise<WAMessage>) | null = null;
// History scroll-back: asks his own phone for older messages of one chat (a message to himself, never to anyone else).
let historyFetch: ((count: number, key: { remoteJid: string; id: string; fromMe: boolean }, ts: number) => Promise<string>) | null = null;
let replying = false;
let replyingSince = 0;
/** Never wait on WhatsApp for ever: a step that hangs fails after `ms`, so sending can't freeze. */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(`${what} took too long`)), ms))]);
}
const sentTimes: number[] = [];
const manualTimes: number[] = [];

interface ReplyTools {
  send: (jid: string, content: { text: string }) => Promise<{ key?: { id?: string | null } } | undefined>;
  read: (keys: Array<{ remoteJid: string; id: string; fromMe: boolean }>) => Promise<void>;
  presence: (type: 'available' | 'unavailable' | 'composing' | 'paused', jid?: string) => Promise<void>;
}

const HISTORY_PENDING = 'history-pending.jsonl';
const HISTORY_UPLOADING = 'history-uploading.jsonl';
const HISTORY_CHECK_MS = 20_000;
const TICK_MS = 10 * 60_000;
let historyBusy = false;

/** Uploads saved history in pieces of up to 40 chats; keeps the file and retries if the CRM is unreachable. */
async function uploadHistory(): Promise<void> {
  if (historyBusy) return;
  if (!existsSync(HISTORY_UPLOADING)) {
    if (!existsSync(HISTORY_PENDING)) return;
    renameSync(HISTORY_PENDING, HISTORY_UPLOADING); // new history keeps landing in a fresh pending file
  }
  historyBusy = true;
  try {
    const byChat = new Map<string, { chat_phone: string; push_name: string | null; messages: Array<Record<string, unknown>> }>();
    for (const line of readFileSync(HISTORY_UPLOADING, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const m = JSON.parse(line) as { chat_phone: string; push_name: string | null; id: string; from_me: boolean; text: string; sent_at: string };
        const chat = byChat.get(m.chat_phone) ?? { chat_phone: m.chat_phone, push_name: null, messages: [] };
        if (!m.from_me && m.push_name) chat.push_name = m.push_name;
        chat.messages.push({ id: m.id, from_me: m.from_me, text: m.text, sent_at: m.sent_at });
        byChat.set(m.chat_phone, chat);
      } catch {
        /* skip a damaged line */
      }
    }
    const chats = [...byChat.values()];
    // Small pieces, and each one done is crossed off: a failure retries only what's left.
    for (let i = 0; i < chats.length; i += 10) {
      const piece = chats.slice(i, i + 10);
      await post('/api/hermes/linked/history', { chats: piece });
      const done = new Set(piece.map((c) => c.chat_phone));
      const rest = readFileSync(HISTORY_UPLOADING, 'utf8').split('\n').filter((line) => {
        if (!line.trim()) return false;
        try {
          return !done.has((JSON.parse(line) as { chat_phone: string }).chat_phone);
        } catch {
          return false;
        }
      });
      writeFileSync(HISTORY_UPLOADING, rest.length ? `${rest.join('\n')}\n` : '');
      console.log(`[reader] history: ${Math.min(i + 10, chats.length)}/${chats.length} chats saved`);
    }
    rmSync(HISTORY_UPLOADING, { force: true });
    if (chats.length) console.log(`[reader] history uploaded: ${chats.length} chats`);
  } catch (err) {
    console.error('[reader] history upload failed, will retry:', (err as Error).message);
  } finally {
    historyBusy = false;
  }
}

/** Every 10 minutes: lets the CRM sort the backlog and run the daily follow-up sweep. */
async function tick(): Promise<void> {
  if (!connected) return;
  await post('/api/hermes/linked/outbox', { action: 'tick' }).catch((err) =>
    console.error('[reader] tick failed:', (err as Error).message),
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const between = (a: number, b: number) => a + Math.random() * (b - a);

/**
 * Cover-mode replies, one at a time, paced like a person: read the
 * message, a pause, typing for about as long as the text takes, send.
 * The CRM decides what is due (switch on, cover on, his hours, limits,
 * replies only); this side adds its own hourly brake as a second lock.
 */
async function sendDueReplies(): Promise<void> {
  // A previous round stuck for 3+ minutes (should never happen now): start again.
  if (replying && Date.now() - replyingSince > 180_000) {
    console.warn('[reader] send round was stuck; starting again');
    replying = false;
  }
  if (!connected || !activeReplyTools || replying || !SEND_REPLIES) return;
  replying = true;
  replyingSince = Date.now();
  const t = activeReplyTools;
  try {
    const res = await fetch(`${CRM_URL}/api/hermes/linked/outbox`, {
      method: 'POST',
      signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/json', 'X-Hermes-Signature': sign(JSON.stringify({ account_id: ACCOUNT_ID, action: 'claim' })) },
      body: JSON.stringify({ account_id: ACCOUNT_ID, action: 'claim' }),
    });
    if (!res.ok) return;
    const { replies } = (await res.json()) as { replies?: Array<{ id: string; to_phone: string; text: string; reply_to_wa_id: string | null; kind?: string }> };
    for (const r of replies ?? []) {
      const manual = r.kind === 'manual';
      // Separate brakes: his own typed messages, and cover-mode replies.
      const times = manual ? manualTimes : sentTimes;
      while (times.length && Date.now() - times[0] > 3600_000) times.shift();
      const brake = manual ? LOCAL_MANUAL_BRAKE : LOCAL_HOURLY_BRAKE;
      const digits = String(r.to_phone).replace(/\D/g, '');
      const text = String(r.text ?? '').trim();
      let result: { ok: boolean; wa_message_id?: string | null; error?: string };
      if (times.length >= brake) {
        result = { ok: false, error: 'hourly brake on the Mac reached' };
      } else if (digits.length < 8 || digits.length > 15 || !text || text.length > 1500) {
        result = { ok: false, error: 'refused by the reader: bad number or text' };
      } else {
        const jid = `${digits}@s.whatsapp.net`;
        try {
          await within(t.presence('available'), 15_000, 'presence').catch(() => undefined);
          if (r.reply_to_wa_id) await within(t.read([{ remoteJid: jid, id: r.reply_to_wa_id, fromMe: false }]), 15_000, 'read receipt').catch(() => undefined);
          // His own messages: he already wrote them, so only a short, natural typing moment.
          await sleep(manual ? between(500, 1_500) : between(2_000, 6_000));
          await within(t.presence('composing', jid), 15_000, 'typing').catch(() => undefined);
          await sleep(manual ? Math.min(4_000, 800 + text.length * 15) : Math.min(25_000, Math.max(2_000, (text.length / 4) * 1000 * between(0.8, 1.2))));
          await within(t.presence('paused', jid), 15_000, 'typing').catch(() => undefined);
          const sent = await within(t.send(jid, { text }), 45_000, 'send');
          times.push(Date.now());
          result = { ok: true, wa_message_id: sent?.key?.id ?? null };
        } catch (err) {
          result = { ok: false, error: (err as Error).message.slice(0, 200) };
        } finally {
          if (!manual) await sleep(between(3_000, 10_000));
          await within(t.presence('unavailable'), 15_000, 'presence').catch(() => undefined);
        }
      }
      await post('/api/hermes/linked/outbox', { action: 'result', id: r.id, ...result }).catch((err) =>
        console.error('[reader] could not report a send result:', (err as Error).message),
      );
    }
  } catch (err) {
    console.error('[reader] reply check failed:', (err as Error).message);
  } finally {
    replying = false;
  }
}

function sign(body: string): string {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')}`;
}

async function post(path: string, payload: Record<string, unknown>): Promise<void> {
  const body = JSON.stringify({ account_id: ACCOUNT_ID, ...payload });
  const res = await fetch(`${CRM_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hermes-Signature': sign(body) },
    body,
  });
  if (!res.ok) throw new Error(`CRM answered ${res.status}`);
}

// Voice notes: downloaded the way his WhatsApp does when he plays one (read-only), sent for
// transcription, and filed as text. Too big, or failing three times: filed as "[voice note]".
const MAX_VOICE_BYTES = 2_500_000;
const voiceQueue: { msg: WAMessage; out: ChatOut; tries: number }[] = [];
let voiceBusy = false;

async function processVoice(): Promise<void> {
  if (voiceBusy || !voiceQueue.length || !mediaReupload) return;
  voiceBusy = true;
  try {
    while (voiceQueue.length) {
      const item = voiceQueue[0];
      const audio = unwrap(item.msg.message)?.audioMessage;
      const size = Number(audio?.fileLength ?? 0);
      if (!audio || size > MAX_VOICE_BYTES) {
        chatQueue.push(item.out);
        voiceQueue.shift();
        continue;
      }
      try {
        const buf = (await downloadMediaMessage(item.msg, 'buffer', {}, { logger, reuploadRequest: mediaReupload })) as Buffer;
        if (buf.length > MAX_VOICE_BYTES) throw new Error('too large');
        await post('/api/hermes/linked/voice', {
          own_phone: ownPhone,
          message: item.out,
          audio_b64: buf.toString('base64'),
          mime: audio.mimetype ?? 'audio/ogg',
          seconds: audio.seconds ?? null,
        });
        voiceQueue.shift();
      } catch (err) {
        item.tries++;
        console.error('[reader] voice note not delivered:', (err as Error).message);
        if (item.tries >= 3 || (err as Error).message === 'too large') {
          chatQueue.push(item.out); // still shows in the CRM as "[voice note]"
          voiceQueue.shift();
        }
        break; // try again on the next flush
      }
    }
  } finally {
    voiceBusy = false;
  }
}

// Client documents, downloaded read-only (like opening them on the phone):
//  • PDFs and office files: uploaded straight to the CRM's private storage, then sent with the message.
//  • Photos: sent to the CRM, which keeps only those that are documents (title deed, Emirates ID,
//    passport, Ejari, cheque…). Ordinary photos and all videos stay on the phone ("[photo]", "[video]").
// Too big or failing three times: the message still arrives, without the file.
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
const MEDIA_KINDS = new Set(['document', 'image']);
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const mediaQueue: { msg: WAMessage; out: ChatOut; tries: number }[] = [];
let mediaBusy = false;

async function signedJson<T>(path: string, payload: Record<string, unknown>): Promise<T> {
  const body = JSON.stringify({ account_id: ACCOUNT_ID, ...payload });
  const res = await fetch(`${CRM_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hermes-Signature': sign(body) },
    body,
  });
  if (!res.ok) throw new Error(`CRM answered ${res.status}`);
  return (await res.json()) as T;
}

async function processMedia(): Promise<void> {
  if (mediaBusy || !mediaQueue.length || !mediaReupload) return;
  mediaBusy = true;
  try {
    while (mediaQueue.length) {
      const item = mediaQueue[0];
      const m = unwrap(item.msg.message);
      const isPhoto = Boolean(m?.imageMessage);
      const media = m?.imageMessage ?? m?.documentMessage ?? null;
      const size = Number(media?.fileLength ?? 0);
      const mime = (media?.mimetype ?? '').split(';')[0].trim();
      const fileName = m?.documentMessage?.fileName ?? null;
      if (!media || !mime || size > (isPhoto ? MAX_PHOTO_BYTES : MAX_MEDIA_BYTES)) {
        chatQueue.push(item.out);
        mediaQueue.shift();
        continue;
      }
      try {
        const buf = (await downloadMediaMessage(item.msg, 'buffer', {}, { logger, reuploadRequest: mediaReupload })) as Buffer;
        if (buf.length > (isPhoto ? MAX_PHOTO_BYTES : MAX_MEDIA_BYTES)) throw new Error('too large');
        if (isPhoto) {
          // The CRM checks it, keeps it only if it's a document, and files the message itself.
          await post('/api/hermes/linked/photo', { own_phone: ownPhone, message: item.out, image_b64: buf.toString('base64'), mime });
          mediaQueue.shift();
          continue;
        }
        const { path, url } = await signedJson<{ path: string; url: string }>('/api/hermes/linked/media-upload', {
          message_id: item.out.id, mime, size: buf.length,
        });
        const up = await fetch(url, { method: 'PUT', headers: { 'Content-Type': mime, 'x-upsert': 'true' }, body: new Uint8Array(buf) });
        if (!up.ok) throw new Error(`storage answered ${up.status}`);
        chatQueue.push({ ...item.out, media_path: path, media_mime: mime, file_name: fileName });
        mediaQueue.shift();
      } catch (err) {
        item.tries++;
        const msg = (err as Error).message;
        console.error('[reader] media not stored:', msg);
        // 415 = a type the CRM doesn't keep (e.g. a zip): send the message without the file.
        if (item.tries >= 3 || msg === 'too large' || msg.includes('415') || msg.includes('413')) {
          chatQueue.push(item.out);
          mediaQueue.shift();
        }
        break; // try again on the next flush
      }
    }
  } finally {
    mediaBusy = false;
  }
}

// History scroll-back (switched on in the CRM): about one request a minute, a daily cap, one chat
// at a time, clients first. What the phone sends back arrives as history and is uploaded like the
// link-time history. Read-only: the request goes to his own phone, nothing to any contact.
const BACKFILL_MS = 60_000;
const BACKFILL_DAILY_CAP = 300;
let backfillDay = '';
let backfillCount = 0;

async function backfill(): Promise<void> {
  if (!connected || !historyFetch || !READ_CHATS) return;
  const day = new Date().toISOString().slice(0, 10);
  if (day !== backfillDay) {
    backfillDay = day;
    backfillCount = 0;
  }
  if (backfillCount >= BACKFILL_DAILY_CAP) return;
  try {
    const { target } = await signedJson<{ target: { chat_phone: string; oldest_id: string; oldest_from_me: boolean; oldest_ts: number; count: number } | null }>(
      '/api/hermes/linked/outbox', { action: 'backfill' },
    );
    if (!target) return;
    await sleep(between(2_000, 15_000)); // not on the minute, like a person scrolling
    // Most chats are now keyed by LID: ask about the chat the way the phone knows it.
    const pn = `${target.chat_phone}@s.whatsapp.net`;
    const lid = lidForPn ? await lidForPn(pn).catch(() => null) : null;
    await historyFetch(Math.min(target.count, 50), { remoteJid: lid ?? pn, id: target.oldest_id, fromMe: target.oldest_from_me }, target.oldest_ts * 1000);
    console.log(`[reader] asked the phone for older messages (${lid ? 'lid' : 'pn'} chat)`);
    backfillCount++;
  } catch (err) {
    console.error('[reader] history request failed:', (err as Error).message);
  }
}

// Saved contact names (his phone's address book, which WhatsApp shares with linked devices),
// sent to the CRM so chats show his names, not bare numbers. Read-only: nothing is sent to anyone.
const BOOK_MARKER = 'contacts-synced-v2.txt'; // v2: also names on the new LID-addressed contacts
const book = new Map<string, string>();
const bookByLid = new Map<string, string>(); // saved names whose phone number we still have to look up
// Chats are now addressed by LID (WhatsApp's private ids) as well as by phone number.
let lidForPn: ((pn: string) => Promise<string | null>) | null = null;
let pnForLid: ((lid: string) => Promise<string | null>) | null = null;
let bookResync: (() => Promise<void>) | null = null;

/** Pure: a saved name and phone from a Baileys contact, or null (push names are not his names). */
export function savedContact(c: { id?: string | null; name?: string | null; phoneNumber?: string | null }): { phone: string; name: string } | null {
  const name = (c.name ?? '').trim();
  const jid = [c.phoneNumber, c.id].find((j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net'));
  if (!name || !jid) return null;
  const phone = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return phone.length >= 8 ? { phone, name: name.slice(0, 120) } : null;
}

function noteContacts(list: Array<{ id?: string | null; name?: string | null; phoneNumber?: string | null; lid?: string | null }>): void {
  for (const c of list) {
    const s = savedContact(c);
    if (s) book.set(s.phone, s.name);
    else if ((c.name ?? '').trim()) {
      const lid = [c.id, c.lid].find((j) => typeof j === 'string' && j.endsWith('@lid'));
      if (lid) bookByLid.set(lid, (c.name as string).trim().slice(0, 120));
    }
  }
}

async function flushBook(): Promise<void> {
  // Saved names on LID contacts: find their phone number first.
  if (bookByLid.size && pnForLid) {
    for (const [lid, name] of [...bookByLid]) {
      const pn = await pnForLid(lid).catch(() => null);
      const phone = pn ? pn.split('@')[0].split(':')[0].replace(/\D/g, '') : '';
      if (phone.length >= 8) book.set(phone, name);
      if (pn !== null || phone) bookByLid.delete(lid);
    }
  }
  if (!book.size) return;
  const all = [...book.entries()].map(([phone, name]) => ({ phone, name }));
  for (let i = 0; i < all.length; i += 500) {
    const chunk = all.slice(i, i + 500);
    try {
      await signedJson('/api/hermes/linked/contacts', { contacts: chunk });
      for (const c of chunk) if (book.get(c.phone) === c.name) book.delete(c.phone);
    } catch (err) {
      console.error('[reader] contact names upload failed:', (err as Error).message);
      return;
    }
  }
}

async function flush(): Promise<void> {
  await processVoice();
  await processMedia();
  if (chatQueue.length) {
    const batch = chatQueue.splice(0, MAX_BATCH);
    try {
      await post('/api/hermes/linked/ingest', { own_phone: ownPhone, messages: batch });
    } catch (err) {
      console.error('[reader] chats not delivered, will retry:', (err as Error).message);
      chatQueue.unshift(...batch);
      chatQueue.splice(MAX_QUEUE);
    }
  }
  if (groupQueue.length) {
    const batch = groupQueue.splice(0, MAX_BATCH);
    try {
      await post('/api/hermes/groups/ingest', { messages: batch });
    } catch (err) {
      console.error('[reader] group posts not delivered, will retry:', (err as Error).message);
      groupQueue.unshift(...batch);
      groupQueue.splice(MAX_QUEUE);
    }
  }
}

const QR_PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5">
<title>Link WhatsApp</title>
<body style="font-family:-apple-system,sans-serif;text-align:center;padding:40px">
<h2>Scan with WhatsApp</h2>
<p>On your phone: WhatsApp → Settings → Linked devices → Link a device, then point it at this code.</p>
<img src="qr.png?ts=${'${Date.now()}'}" width="320" height="320" alt="QR code" onerror="this.replaceWith('Waiting for the code…')">
<p style="color:#888">This page refreshes itself; the code changes every minute.</p>
</body>`;
const LINKED_PAGE = `<!doctype html><meta charset="utf-8"><title>Linked</title>
<body style="font-family:-apple-system,sans-serif;text-align:center;padding:40px"><h2>✅ WhatsApp linked</h2><p>You can close this page.</p></body>`;

/** Writes the current QR to qr.png (shown by qr.html, which refreshes itself) and to the log. */
async function showQr(qr: string): Promise<void> {
  try {
    await QRCode.toFile('qr.png', qr, { width: 320, margin: 2 });
    writeFileSync('qr.html', QR_PAGE.replace("${Date.now()}", String(Date.now())));
    const term = await QRCode.toString(qr, { type: 'terminal', small: true });
    // For a server with no browser: shown live by server-qr.sh over SSH.
    writeFileSync('qr.txt', term);
    console.log(term);
    console.log('Scan with WhatsApp → Settings → Linked devices → Link a device (or open ~/hermes-reader/qr.html).');
  } catch (err) {
    console.error('[reader] could not draw the QR code:', (err as Error).message);
  }
}

function disabled(name: string) {
  return () => {
    throw new Error(`[reader] ${name} is disabled: this reader never sends anything.`);
  };
}

async function start(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const sock = makeWASocket({
    auth: state,
    logger,
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    // Full history makes WhatsApp refuse the link with this client (tested), so take the normal
    // link-time history: recent messages of recent chats. That's what Hermes learns from and sorts.
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    // Keep the linking window open about 6 minutes, so a pairing code stays valid long enough to type.
    qrTimeout: 60_000,
  });

  // Only the paced cover-reply sender below keeps these three, and it only sends what the CRM
  // hands it after re-checking every rule. Nothing else in this process can send, read-mark,
  // show presence or edit chats.
  const replyTools = {
    send: sock.sendMessage.bind(sock),
    read: sock.readMessages.bind(sock),
    presence: sock.sendPresenceUpdate.bind(sock),
  };
  const s = sock as unknown as Record<string, unknown>;
  for (const name of ['sendMessage', 'readMessages', 'sendPresenceUpdate', 'presenceSubscribe', 'chatModify', 'sendReceipts', 'updateProfileStatus', 'updateProfileName']) {
    if (typeof s[name] === 'function') s[name] = disabled(name);
  }
  activeReplyTools = replyTools;
  mediaReupload = sock.updateMediaMessage.bind(sock);
  historyFetch = sock.fetchMessageHistory.bind(sock) as typeof historyFetch;
  bookResync = () => sock.resyncAppState(['critical_unblock_low'], true);
  const lids = (sock as unknown as { signalRepository?: { lidMapping?: { getLIDForPN(pn: string): Promise<string | null>; getPNForLID(lid: string): Promise<string | null> } } }).signalRepository?.lidMapping;
  lidForPn = lids ? (pn) => lids.getLIDForPN(pn) : null;
  pnForLid = lids ? (lid) => lids.getPNForLID(lid) : null;
  sock.ev.on('contacts.upsert', (list) => noteContacts(list));
  sock.ev.on('contacts.update', (list) => noteContacts(list));

  sock.ev.on('creds.update', saveCreds);

  // Linked = WhatsApp has told us who we are. (`registered` is only set by pairing codes, never by a QR link.)
  const linking = !sock.authState.creds.me?.id;
  if (linking && LINK_WITH === 'code' && !PAIR_PHONE) {
    console.error('LINK_WITH=code needs PAIR_PHONE (your WhatsApp number, e.g. 971585370247).');
    process.exit(1);
  }
  let codeRequested = false;

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    // Ask for the pairing code once WhatsApp is ready to link (the first QR), once per connection.
    if (qr && linking && LINK_WITH === 'qr') {
      await showQr(qr);
    }
    if (qr && linking && LINK_WITH === 'code' && !codeRequested) {
      codeRequested = true;
      try {
        const code = await sock.requestPairingCode(PAIR_PHONE);
        const until = new Date(Date.now() + 5 * 60_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
        writeFileSync('pairing-code.txt', `${code} (use before ${until})\n`);
        console.log(`\nPairing code: ${code}  (use before ${until})\nOn your phone: WhatsApp → Settings → Linked devices → Link a device → "Link with phone number instead", then type the code.\n`);
      } catch (err) {
        console.error('[reader] could not get a pairing code:', (err as Error).message);
      }
    }
    if (connection === 'open') {
      if (linking) {
        writeFileSync('pairing-code.txt', 'Linked.\n');
        writeFileSync('qr.html', LINKED_PAGE);
        rmSync('qr.png', { force: true });
      }
      attempts = 0;
      offlineTries = 0;
      connected = true;
      // Clear an old 'Stopped: …' note so the server watchdog doesn't act on it.
      if (existsSync('pairing-code.txt') && readFileSync('pairing-code.txt', 'utf8').startsWith('Stopped')) writeFileSync('pairing-code.txt', '');
      // Once: ask the phone for the saved contact names (what WhatsApp Desktop does when linking).
      if (READ_CHATS && !existsSync(BOOK_MARKER)) {
        setTimeout(() => {
          void bookResync?.().then(() => writeFileSync(BOOK_MARKER, new Date().toISOString() + '\n'))
            .catch((err) => console.error('[reader] contact names sync failed:', (err as Error).message));
        }, 20_000);
      }
      const me = sock.user;
      ownPhone = (me?.id ?? '').split(':')[0].split('@')[0].replace(/\D/g, '');
      ownJids = [me?.id, (me as { lid?: string } | undefined)?.lid].filter(Boolean).map((j) => `${String(j).split(':')[0].split('@')[0]}`);
      if (LIST_ONLY || GROUP_IDS.size > 0) {
        // One lookup per connection, only to name the groups.
        const groups = await sock.groupFetchAllParticipating();
        for (const [id, g] of Object.entries(groups)) groupNames.set(id, g.subject);
      }
      if (LIST_ONLY) {
        console.log('Your groups (id  name):');
        for (const [id, name] of groupNames) console.log(`${id}  ${name}`);
        console.log('\nPut the ids you want read in GROUP_IDS, comma-separated, and in the CRM settings (monitored_groups).');
        process.exit(0);
      }
      console.log(`[reader] connected as +${ownPhone}. Chats: ${READ_CHATS ? 'on' : 'off'}. Groups: ${GROUP_IDS.size}. Sends only what the CRM hands over.`);
    }
    if (connection === 'close') {
      connected = false;
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      const stop = shouldStopFor(code, DisconnectReason as unknown as Record<string, number>);
      if (stop && linking && linkTries < MAX_LINK_TRIES) {
        // A half-finished link: start again with a clean slate and a new code, a few times at most.
        linkTries++;
        console.warn(`[reader] linking didn't complete (${stop}); starting a fresh link, try ${linkTries} of ${MAX_LINK_TRIES}`);
        rmSync('./auth', { recursive: true, force: true });
        writeFileSync('pairing-code.txt', '');
        setTimeout(() => void start(), 5_000);
        return;
      }
      if (stop) {
        console.error(`[reader] stopped: ${stop}. Not reconnecting. Check WhatsApp → Linked devices on your phone, then run the setup again.`);
        writeFileSync('pairing-code.txt', `Stopped: ${stop}. Run the setup again to link.\n`);
        await flush();
        // Exit code 2 tells pm2 not to restart it: no reconnect loop.
        process.exit(2);
      }
      const R = DisconnectReason as unknown as Record<string, number>;
      const why = (lastDisconnect?.error as Error | undefined)?.message ?? 'unknown';
      // Right after the phone accepts the link, WhatsApp asks for one quick restart: that's expected.
      if (code === R.restartRequired) {
        console.warn('[reader] linked; restarting the connection once, as WhatsApp asks');
        setTimeout(() => void start(), 2_000);
        return;
      }
      // No internet (Mac asleep, Wi-Fi dropped): not WhatsApp refusing us, so never a reason to give up.
      // Keep trying every 30s–2min until the network is back.
      if (isNetworkDown(why)) {
        offlineTries++;
        const w = Math.min(120_000, 30_000 * offlineTries);
        console.warn(`[reader] no internet (${why}), trying again in ${Math.round(w / 1000)}s`);
        setTimeout(() => void start(), w);
        return;
      }
      offlineTries = 0;
      // Every other close counts, linking or not, and waits longer each time. Never a tight loop.
      attempts++;
      if (linking && attempts > MAX_LINK_CONNECTS) {
        console.error(`[reader] stopped: WhatsApp kept closing the link (${code ?? '?'}: ${why}). Wait an hour, then run the setup again.`);
        writeFileSync('pairing-code.txt', 'Stopped: WhatsApp kept closing the link. Wait an hour, then run the setup again.\n');
        process.exit(2);
      }
      const wait = Math.min(600_000, 5_000 * 2 ** Math.min(attempts - 1, 7));
      console.warn(`[reader] connection closed (${code ?? 'unknown'}: ${why}), retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(() => void start(), wait);
    }
  });

  // History WhatsApp hands over at link time: saved to disk, uploaded in pieces, never treated as new messages.
  sock.ev.on('messaging-history.set', ({ messages, contacts }) => {
    noteContacts(contacts ?? []);
    if (!READ_CHATS) return;
    const lines: string[] = [];
    for (const msg of messages as WAMessage[]) {
      const c = classify(msg, { ownJids, readChats: true, groupIds: new Set(), groupNames, ignore: IGNORE });
      if (c.type !== 'chat' || c.message.self || !c.message.text) continue;
      const m = c.message;
      lines.push(JSON.stringify({ chat_phone: m.chat_phone, push_name: m.push_name, id: m.id, from_me: m.from_me, text: m.text, sent_at: m.sent_at }));
    }
    if (lines.length) appendFileSync(HISTORY_PENDING, lines.join('\n') + '\n');
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    // Live messages only. "append" carries what he sends from his phone; history is never requested.
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages as WAMessage[]) {
      if (!isRecent(msg, Date.now())) continue;
      const c = classify(msg, { ownJids, readChats: READ_CHATS, groupIds: GROUP_IDS, groupNames, ignore: IGNORE });
      if (c.type === 'chat' && c.message.kind === 'voice' && TRANSCRIBE_VOICE) voiceQueue.push({ msg, out: c.message, tries: 0 });
      else if (c.type === 'chat' && MEDIA_KINDS.has(c.message.kind) && SAVE_MEDIA) mediaQueue.push({ msg, out: c.message, tries: 0 });
      else if (c.type === 'chat') chatQueue.push(c.message);
      else if (c.type === 'group') groupQueue.push(c.post);
    }
    chatQueue.splice(MAX_QUEUE);
    groupQueue.splice(MAX_QUEUE);
    voiceQueue.splice(50);
    mediaQueue.splice(100);
  });
}

if (!LIST_ONLY && !READ_CHATS && GROUP_IDS.size === 0) {
  console.error('Nothing to read: READ_CHATS is off and GROUP_IDS is empty.');
  process.exit(1);
}
setInterval(() => void flush(), FLUSH_MS);
if (!LIST_ONLY) {
  setInterval(() => void sendDueReplies(), REPLY_CHECK_MS);
  setInterval(() => void uploadHistory(), HISTORY_CHECK_MS);
  setInterval(() => void tick(), TICK_MS);
  setInterval(() => void backfill(), BACKFILL_MS);
  setInterval(() => void flushBook(), 30_000);
}
void start();
