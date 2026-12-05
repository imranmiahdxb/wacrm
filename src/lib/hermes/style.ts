// ============================================================
// Learning how Imran writes, from WhatsApp chat exports.
//
// 1. parseWhatsAppExport: reads iPhone ("[dd/mm/yyyy, hh:mm:ss] Name: …")
//    and Android ("dd/mm/yyyy, hh:mm - Name: …") exports, multi-line
//    messages included, skipping media placeholders and system lines.
// 2. buildStylePairs: merges consecutive messages per side and pairs
//    each of Imran's turns with what the other person said just before.
// 3. scrubPersonal: strips phone numbers, emails, Emirates ID / long
//    digit runs and links' paths before anything is stored.
// 4. pickExamples: chooses the pairs most relevant to an incoming
//    message (plus a few openers) for the cover-mode prompt.
// All pure; storage happens in style-store.ts.
// ============================================================

import { unzipSync, strFromU8 } from 'fflate';

export interface ExportMessage {
  sentAt: string | null;
  sender: string;
  text: string;
}

export interface StylePair {
  context: string | null;
  reply: string;
  isOpener: boolean;
  sentAt: string | null;
}

const IOS = /^‎?\[(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?\]\s+([^:]{1,80}):\s?(.*)$/;
const ANDROID = /^‎?(\d{1,2})\/(\d{1,2})\/(\d{2,4}),?\s+(\d{1,2}):(\d{2})\s*([AaPp][Mm])?\s+-\s+([^:]{1,80}):\s?(.*)$/;

const SKIP = [
  /omitted$/i,
  /^<media omitted>$/i,
  /^<attached:/i,
  /^this message was deleted$/i,
  /^you deleted this message$/i,
  /^messages and calls are end-to-end encrypted/i,
  /^(missed )?(voice|video) call/i,
  /^null$/,
  /^<this message was edited>$/i,
];

function toIso(d: string, m: string, y: string, h: string, min: string, ampm?: string): string | null {
  let hour = Number(h);
  if (ampm) {
    const pm = ampm.toLowerCase() === 'pm';
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  const year = y.length === 2 ? 2000 + Number(y) : Number(y);
  const t = Date.UTC(year, Number(m) - 1, Number(d), hour, Number(min));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function parseWhatsAppExport(text: string): ExportMessage[] {
  const out: ExportMessage[] = [];
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/[‎‏‪-‮]/g, '');
    let m = line.match(IOS);
    if (m) {
      out.push({ sentAt: toIso(m[1], m[2], m[3], m[4], m[5], m[7]), sender: m[8].trim(), text: m[9] });
      continue;
    }
    m = line.match(ANDROID);
    if (m) {
      out.push({ sentAt: toIso(m[1], m[2], m[3], m[4], m[5], m[6]), sender: m[7].trim(), text: m[8] });
      continue;
    }
    // Continuation of a multi-line message.
    if (out.length > 0 && line.trim()) out[out.length - 1].text += `\n${line}`;
  }
  return out
    .map((x) => ({ ...x, text: x.text.trim() }))
    .filter((x) => x.text && !SKIP.some((re) => re.test(x.text)));
}

/** Removes personal identifiers before anything is stored or sent to a model. */
export function scrubPersonal(text: string): string {
  return text
    .replace(/\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/g, '[id]') // Emirates ID
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/(?:\+|00)?\d[\d\s().-]{7,}\d/g, '[number]') // phones, accounts, long digit runs
    .replace(/https?:\/\/([^/\s]+)\S*/g, 'https://$1/…')
    .trim();
}

/** Which sender is the operator, by name match (case-insensitive, either way round). */
export function isOperator(sender: string, operatorNames: string[]): boolean {
  const s = sender.toLowerCase();
  return operatorNames.some((n) => {
    const name = n.toLowerCase().trim();
    return name.length >= 3 && (s.includes(name) || name.includes(s));
  });
}

export function buildStylePairs(messages: ExportMessage[], operatorNames: string[]): StylePair[] {
  // Merge consecutive messages from the same side into one turn.
  const turns: Array<{ op: boolean; text: string; sentAt: string | null }> = [];
  for (const msg of messages) {
    const op = isOperator(msg.sender, operatorNames);
    const last = turns[turns.length - 1];
    if (last && last.op === op) last.text += `\n${msg.text}`;
    else turns.push({ op, text: msg.text, sentAt: msg.sentAt });
  }
  const pairs: StylePair[] = [];
  let seenOperator = false;
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (!t.op) continue;
    const prev = i > 0 && !turns[i - 1].op ? turns[i - 1].text : null;
    const reply = scrubPersonal(t.text).slice(0, 1200);
    if (reply.replace(/\[(number|email|id)\]/g, '').trim().length < 2) continue;
    pairs.push({
      context: prev ? scrubPersonal(prev).slice(-800) : null,
      reply,
      isOpener: !seenOperator && i === 0,
      sentAt: t.sentAt,
    });
    seenOperator = true;
  }
  return pairs;
}

/** Reads an export as uploaded: a .txt, or a .zip holding _chat.txt. */
export function exportTextFromFile(bytes: Uint8Array): string {
  const isZip = bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return strFromU8(bytes);
  const files = unzipSync(bytes, { filter: (f) => f.name.toLowerCase().endsWith('.txt') && f.originalSize < 20_000_000 });
  const name = Object.keys(files).find((n) => n.toLowerCase().endsWith('_chat.txt')) ?? Object.keys(files)[0];
  if (!name) throw new Error('No chat text found in the zip');
  return strFromU8(files[name]);
}

const STOP = new Set('the a an and or to of in on for is are it i you we my your me be with at this that have has do can will just so hi hello thanks please ok'.split(' '));

function tokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

/** The k most relevant pairs for an incoming message, always including a couple of openers. */
export function pickExamples<T extends { context: string | null; reply: string; is_opener: boolean }>(
  examples: T[],
  incoming: string,
  k = 12,
): T[] {
  const q = tokens(incoming);
  const scored = examples.map((e, i) => {
    const words = tokens(`${e.context ?? ''} ${e.reply}`);
    let overlap = 0;
    for (const w of q) if (words.has(w)) overlap++;
    return { e, score: overlap + (e.context ? 0.1 : 0), i };
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const reserveForOpeners = k >= 6 ? 2 : 1;
  const chosen = scored.slice(0, Math.max(1, k - reserveForOpeners)).map((s) => s.e);
  for (const e of examples.filter((x) => x.is_opener)) {
    if (chosen.length >= k) break;
    if (!chosen.includes(e)) chosen.push(e);
  }
  return chosen;
}
