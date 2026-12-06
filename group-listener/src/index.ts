// ============================================================
// Hermes WhatsApp reader — READ-ONLY.
//
// Links to Imran's WhatsApp as a linked device (it shows up as
// "WhatsApp on Mac" in Linked devices) and forwards to the CRM:
//   - one-to-one chats (READ_CHATS=on, the default): client messages,
//     what he sends from his phone, and his "Message yourself" notes;
//   - posts in the broker groups listed in GROUP_IDS.
//
// It is built to behave like a quiet WhatsApp Desktop that is only
// ever reading:
//   - it can't send: every sending method is disabled at start-up;
//   - it never marks chats as read, never shows "online" or "typing",
//     never downloads media or looks up profiles, and ignores the
//     history WhatsApp syncs on linking (it only forwards new messages);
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
//   PAIR_PHONE            your WhatsApp number, for the first link only, e.g. 971585370247
//
// First run:  npm install && npm run build && npm run list-groups
// Then:       npm start (keep it running, e.g. with pm2). Settings come from .env.
// ============================================================

import { createHmac } from 'node:crypto';
import makeWASocket, { Browsers, DisconnectReason, useMultiFileAuthState, type WAMessage } from 'baileys';
import pino from 'pino';
import { classify, isRecent, shouldStopFor, type Classified } from './classify.js';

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

type GroupPost = Extract<Classified, { type: 'group' }>['post'];
type ChatMessage = Extract<Classified, { type: 'chat' }>['message'];

const groupQueue: GroupPost[] = [];
const chatQueue: ChatMessage[] = [];
const groupNames = new Map<string, string>();
let ownPhone = '';
let ownJids: string[] = [];
let attempts = 0;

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

async function flush(): Promise<void> {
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

function disabled(name: string) {
  return () => {
    throw new Error(`[reader] ${name} is disabled: this reader never sends anything.`);
  };
}

async function start(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'warn' }),
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
  });

  // Read-only by construction: nothing in this process can send, read-mark, show presence or edit chats.
  const s = sock as unknown as Record<string, unknown>;
  for (const name of ['sendMessage', 'readMessages', 'sendPresenceUpdate', 'presenceSubscribe', 'chatModify', 'sendReceipts', 'updateProfileStatus', 'updateProfileName']) {
    if (typeof s[name] === 'function') s[name] = disabled(name);
  }

  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered) {
    if (!PAIR_PHONE) {
      console.error('Not linked yet. Set PAIR_PHONE to your WhatsApp number (e.g. 971585370247) and start again to get a pairing code.');
      process.exit(1);
    }
    setTimeout(async () => {
      const code = await sock.requestPairingCode(PAIR_PHONE);
      console.log(`\nPairing code: ${code}\nOn your phone: WhatsApp → Settings → Linked devices → Link a device → "Link with phone number instead", then type the code.\n`);
    }, 3000);
  }

  sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      attempts = 0;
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
      console.log(`[reader] connected as +${ownPhone}. Chats: ${READ_CHATS ? 'on' : 'off'}. Groups: ${GROUP_IDS.size}. Sending: disabled.`);
    }
    if (connection === 'close') {
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      const stop = shouldStopFor(code, DisconnectReason as unknown as Record<string, number>);
      if (stop) {
        console.error(`[reader] stopped: ${stop}. Not reconnecting. Check WhatsApp → Linked devices on your phone.`);
        await flush();
        process.exit(1);
      }
      attempts++;
      const wait = Math.min(600_000, 5_000 * 2 ** Math.min(attempts, 7));
      console.warn(`[reader] connection closed (${code ?? 'unknown'}), retrying in ${Math.round(wait / 1000)}s`);
      setTimeout(() => void start(), wait);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    // Live messages only. "append" carries what he sends from his phone; history is never requested.
    if (type !== 'notify' && type !== 'append') return;
    for (const msg of messages as WAMessage[]) {
      if (!isRecent(msg, Date.now())) continue;
      const c = classify(msg, { ownJids, readChats: READ_CHATS, groupIds: GROUP_IDS, groupNames, ignore: IGNORE });
      if (c.type === 'chat') chatQueue.push(c.message);
      else if (c.type === 'group') groupQueue.push(c.post);
    }
    chatQueue.splice(MAX_QUEUE);
    groupQueue.splice(MAX_QUEUE);
  });
}

if (!LIST_ONLY && !READ_CHATS && GROUP_IDS.size === 0) {
  console.error('Nothing to read: READ_CHATS is off and GROUP_IDS is empty.');
  process.exit(1);
}
setInterval(() => void flush(), FLUSH_MS);
void start();
