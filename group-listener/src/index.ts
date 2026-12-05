// ============================================================
// Hermes group listener — READ-ONLY.
//
// Links to Imran's WhatsApp as a linked device (like WhatsApp Web),
// reads new posts in the broker groups he chose, and forwards them to
// the CRM (/api/hermes/groups/ingest), signed with HERMES_GROUPS_SECRET.
//
// It never sends messages, never marks chats as read, never appears
// online, and ignores every personal chat. This uses an unofficial
// WhatsApp client: it is against WhatsApp's terms and carries a risk
// to the linked number, which the account owner has accepted.
//
// Env:
//   CRM_URL               https://your-crm.example.com
//   ACCOUNT_ID            the wacrm account id
//   HERMES_GROUPS_SECRET  same value as the CRM's env var (32+ chars)
//   GROUP_IDS             comma-separated group ids to read (from --list-groups)
//   PAIR_PHONE            optional: link with a pairing code instead of a QR, e.g. 971585370247
//
// First run:  npm run build && node dist/index.js --list-groups
// Then:       set GROUP_IDS and run `npm start` (e.g. under pm2 or Docker)
// ============================================================

import { createHmac } from 'node:crypto';
import makeWASocket, { Browsers, DisconnectReason, useMultiFileAuthState, type WAMessage } from 'baileys';
import pino from 'pino';

const LIST_ONLY = process.argv.includes('--list-groups');
const FLUSH_MS = 10_000;
const MAX_BATCH = 100;

function env(name: string, required = !LIST_ONLY): string {
  const v = process.env[name]?.trim() ?? '';
  if (required && !v) throw new Error(`${name} is required`);
  return v;
}

const CRM_URL = env('CRM_URL').replace(/\/+$/, '');
const ACCOUNT_ID = env('ACCOUNT_ID');
const SECRET = env('HERMES_GROUPS_SECRET');
const GROUP_IDS = new Set(env('GROUP_IDS', false).split(',').map((s) => s.trim()).filter(Boolean));
const PAIR_PHONE = env('PAIR_PHONE', false).replace(/\D/g, '');

interface OutgoingPost {
  id: string;
  group_id: string;
  group_name: string | null;
  sender_name: string | null;
  sender_phone: string | null;
  text: string;
  posted_at: string;
}

const queue: OutgoingPost[] = [];
const groupNames = new Map<string, string>();

export function textOf(msg: WAMessage): string | null {
  const m = msg.message;
  if (!m) return null;
  return (
    m.conversation ??
    m.extendedTextMessage?.text ??
    m.imageMessage?.caption ??
    m.videoMessage?.caption ??
    m.documentMessage?.caption ??
    m.ephemeralMessage?.message?.extendedTextMessage?.text ??
    m.ephemeralMessage?.message?.conversation ??
    null
  );
}

function sign(body: string): string {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SECRET).update(`${t}.${body}`).digest('hex')}`;
}

async function flush(): Promise<void> {
  if (queue.length === 0) return;
  const batch = queue.splice(0, MAX_BATCH);
  const body = JSON.stringify({ account_id: ACCOUNT_ID, messages: batch });
  try {
    const res = await fetch(`${CRM_URL}/api/hermes/groups/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hermes-Signature': sign(body) },
      body,
    });
    if (!res.ok) throw new Error(`CRM answered ${res.status}`);
  } catch (err) {
    console.error('[listener] forward failed, will retry:', (err as Error).message);
    queue.unshift(...batch.slice(0, 500)); // keep at most a few hundred while the CRM is down
  }
}

async function start(): Promise<void> {
  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const sock = makeWASocket({
    auth: state,
    logger: pino({ level: 'warn' }),
    browser: Browsers.macOS('Desktop'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false,
    printQRInTerminal: !PAIR_PHONE,
  });
  sock.ev.on('creds.update', saveCreds);

  if (PAIR_PHONE && !sock.authState.creds.registered) {
    setTimeout(async () => {
      const code = await sock.requestPairingCode(PAIR_PHONE);
      console.log(`Pairing code: ${code}  (WhatsApp → Linked devices → Link with phone number)`);
    }, 3000);
  }

  sock.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (connection === 'open') {
      const groups = await sock.groupFetchAllParticipating();
      for (const [id, g] of Object.entries(groups)) groupNames.set(id, g.subject);
      if (LIST_ONLY) {
        console.log('Your groups (id  name):');
        for (const [id, name] of groupNames) console.log(`${id}  ${name}`);
        console.log('\nPut the ids you want read in GROUP_IDS, comma-separated, and in the CRM settings (monitored_groups).');
        process.exit(0);
      }
      console.log(`[listener] connected, reading ${GROUP_IDS.size} group(s)`);
    }
    if (connection === 'close') {
      const code = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) {
        console.error('[listener] logged out: delete ./auth and link again.');
        process.exit(1);
      }
      setTimeout(() => void start(), 5000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return; // live messages only, no history
    for (const msg of messages) {
      const groupId = msg.key.remoteJid ?? '';
      if (!groupId.endsWith('@g.us') || !GROUP_IDS.has(groupId) || msg.key.fromMe) continue;
      const text = textOf(msg)?.trim();
      if (!text || !msg.key.id) continue;
      const participant = msg.key.participantAlt ?? msg.key.participant ?? '';
      const phone = participant.endsWith('@s.whatsapp.net') ? participant.split('@')[0] : null;
      const ts = Number(msg.messageTimestamp ?? Date.now() / 1000);
      queue.push({
        id: msg.key.id,
        group_id: groupId,
        group_name: groupNames.get(groupId) ?? null,
        sender_name: msg.pushName ?? null,
        sender_phone: phone,
        text: text.slice(0, 4000),
        posted_at: new Date(ts * 1000).toISOString(),
      });
    }
  });
}

if (!LIST_ONLY && GROUP_IDS.size === 0) {
  console.error('GROUP_IDS is empty: run with --list-groups first, then set GROUP_IDS.');
  process.exit(1);
}
setInterval(() => void flush(), FLUSH_MS);
void start();
