// ============================================================
// Imran's writing style, learned from his own WhatsApp messages.
//
// 1. styleStats: measured habits (length, capitals, punctuation,
//    emoji, openers, sign-offs, favourite phrases), from every reply.
// 2. A style guide the AI writes once a week from ~250 of his real
//    messages, spread across time and situations.
// 3. Both go into every draft and cover reply, with his real past
//    replies to similar moments, so drafts read like him, not like an AI.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';

export interface StyleStats {
  count: number;
  medianChars: number;
  p90Chars: number;
  lowercaseStart: number; // share 0..1
  endsWithPeriod: number;
  exclamation: number;
  questionShare: number;
  emojiShare: number;
  topEmojis: string[];
  topOpeners: string[];
  topClosers: string[];
  topPhrases: string[];
  multiLine: number;
}

export interface VoiceProfile {
  stats: StyleStats;
  guide: string | null;
}

/** version 2: learned separately per audience. stats/guide are his client voice. */
export interface StyleProfile extends VoiceProfile {
  version?: number;
  colleague?: VoiceProfile | null;
  at: string;
}

export type StyleAudience = 'client' | 'colleague';
export const PROFILE_VERSION = 2;

const EMOJI = /\p{Extended_Pictographic}(‍\p{Extended_Pictographic})*[\u{1F3FB}-\u{1F3FF}]?/gu;
const share = (n: number, d: number) => (d ? Math.round((n / d) * 100) / 100 : 0);

function top(counts: Map<string, number>, k: number, min = 2): string[] {
  return [...counts.entries()].filter(([, n]) => n >= min).sort((a, b) => b[1] - a[1]).slice(0, k).map(([w]) => w);
}

function bump(m: Map<string, number>, key: string) {
  if (key) m.set(key, (m.get(key) ?? 0) + 1);
}

/** Pure: measured habits from his replies. */
export function styleStats(replies: string[]): StyleStats {
  const rs = replies.map((r) => r.trim()).filter((r) => r && !/^\[.*\]$/.test(r));
  const lens = rs.map((r) => r.length).sort((a, b) => a - b);
  const pick = (q: number) => (lens.length ? lens[Math.min(lens.length - 1, Math.floor(q * lens.length))] : 0);
  const emojis = new Map<string, number>();
  const openers = new Map<string, number>();
  const closers = new Map<string, number>();
  const phrases = new Map<string, number>();
  let lower = 0, period = 0, bang = 0, question = 0, withEmoji = 0, multi = 0;
  for (const r of rs) {
    const letters = r.replace(/^[^\p{L}]+/u, '');
    if (letters && letters[0] === letters[0].toLowerCase() && letters[0] !== letters[0].toUpperCase()) lower++;
    if (/\.\s*$/.test(r)) period++;
    if (r.includes('!')) bang++;
    if (r.includes('?')) question++;
    if (r.includes('\n')) multi++;
    const em = r.match(EMOJI) ?? [];
    if (em.length) withEmoji++;
    for (const e of em) bump(emojis, e);
    const words = r.toLowerCase().replace(EMOJI, ' ').replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean);
    if (words.length >= 2) bump(openers, words.slice(0, Math.min(3, words.length)).join(' '));
    if (words.length >= 3) bump(closers, words.slice(-2).join(' '));
    for (let i = 0; i + 2 < words.length && i < 30; i++) bump(phrases, words.slice(i, i + 3).join(' '));
  }
  const n = rs.length;
  return {
    count: n,
    medianChars: pick(0.5),
    p90Chars: pick(0.9),
    lowercaseStart: share(lower, n),
    endsWithPeriod: share(period, n),
    exclamation: share(bang, n),
    questionShare: share(question, n),
    emojiShare: share(withEmoji, n),
    topEmojis: top(emojis, 8),
    topOpeners: top(openers, 12, 3),
    topClosers: top(closers, 8, 3),
    topPhrases: top(phrases, 20, 4),
    multiLine: share(multi, n),
  };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Pure: the measured habits, as rules the model can follow. */
export function statsText(s: StyleStats): string {
  if (!s.count) return '';
  return [
    `- Length: half his messages are under ${s.medianChars} characters; 9 in 10 under ${s.p90Chars}. Stay in that range.`,
    `- Starts with a lowercase letter ${pct(s.lowercaseStart)} of the time. Ends with a full stop ${pct(s.endsWithPeriod)}. Uses "!" in ${pct(s.exclamation)}. Asks a question in ${pct(s.questionShare)}.`,
    `- Emoji in ${pct(s.emojiShare)} of messages${s.topEmojis.length ? `, mostly ${s.topEmojis.join(' ')}` : ''}. Don't add more than he would.`,
    s.multiLine > 0.2 ? `- Often splits into short lines (${pct(s.multiLine)}).` : '- Writes one short block, rarely line breaks.',
    s.topOpeners.length ? `- How he usually starts: ${s.topOpeners.map((o) => `"${o}…"`).join(', ')}` : '',
    s.topClosers.length ? `- How he usually ends: ${s.topClosers.map((o) => `"…${o}"`).join(', ')}` : '',
    s.topPhrases.length ? `- Phrases he uses a lot: ${s.topPhrases.map((p) => `"${p}"`).join(', ')}` : '',
  ].filter(Boolean).join('\n');
}

/** Things AI writes and he doesn't. Checked in the prompt and stripped after. */
export const AI_TELLS = [
  'I hope this message finds you well', 'I hope you are doing well', 'Absolutely', 'Certainly', "I'd be happy to", 'I would be happy to',
  'Feel free to', "Don't hesitate", 'Do not hesitate', 'Please let me know if you have any', 'Looking forward to hearing from you',
  'Thank you for reaching out', 'Thank you for your message', 'Best regards', 'Kind regards', 'Warm regards', 'Great question',
  'I understand your', 'rest assured', 'at your earliest convenience', 'delighted', 'thrilled',
];

/** Pure: removes typography and sign-offs he never uses (em dashes, "Best regards"). */
export function deAI(text: string): string {
  return text
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s*–\s*/g, ' - ')
    .replace(/\n+\s*(best|kind|warm) regards,?\s*\n?.*$/i, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .trim();
}

/** Pure: a spread of his messages for the guide: across time, lengths and situations. */
export function sampleForGuide<T extends { reply: string }>(rows: T[], k = 250): T[] {
  const good = rows.filter((r) => r.reply.trim().length >= 8 && r.reply.length <= 600);
  if (good.length <= k) return good;
  const step = good.length / k;
  return Array.from({ length: k }, (_, i) => good[Math.floor(i * step)]);
}

export function buildGuidePrompt(operatorName: string, audience: StyleAudience = 'client'): string {
  const who = audience === 'client'
    ? 'his CLIENTS: landlords/owners, tenants, buyers and investors'
    : 'other AGENTS and colleagues';
  return `Below are real WhatsApp messages written by ${operatorName}, a Dubai real-estate broker, to ${who} (with what the other person said just before, when known). Describe only how he writes to these people.
Write a style guide another writer could follow to sound exactly like him. Be concrete and copy his real words.
Cover: tone and warmth; how he greets and opens (first contact vs ongoing); how he asks for things; how he follows up; how he says no or "let me check"; sentence length and rhythm; capitals, punctuation, abbreviations, typos he keeps; emoji (which, where, how often); words and phrases he uses a lot; words he never uses${audience === 'client' ? '; any differences between owners, tenants and buyers' : ''}.
End with 10 short "He would write / He would never write" pairs taken from the messages.
Plain text, under 450 words. No preamble.`;
}

/** Loads every stored reply (PostgREST returns at most 1,000 rows per request). */
type ExampleRow = { context: string | null; reply: string; is_opener: boolean; sent_at: string | null };

async function loadPaged(db: SupabaseClient, accountId: string, audiences: string[] | null, max: number): Promise<ExampleRow[]> {
  const pages = await Promise.all(
    Array.from({ length: Math.ceil(max / 1000) }, (_, i) => {
      let q = db.from('style_examples').select('context, reply, is_opener, sent_at').eq('account_id', accountId);
      if (audiences) q = q.in('audience', audiences);
      return q.order('sent_at', { ascending: false, nullsFirst: false }).range(i * 1000, i * 1000 + 999);
    }),
  );
  return pages.flatMap((p) => (p.data ?? []) as ExampleRow[]);
}

/**
 * His past replies to this kind of person (PostgREST returns at most 1,000 rows a request, so paged).
 * Client voice learns only from client chats; if there are too few yet, unclear ones top it up.
 * Banter with friends and colleagues never reaches a client draft.
 */
export async function loadAllExamples(db: SupabaseClient, accountId: string, audience: StyleAudience = 'client', max = 5000): Promise<ExampleRow[]> {
  const rows = await loadPaged(db, accountId, [audience], max);
  if (rows.length >= 40) return rows;
  return [...rows, ...(await loadPaged(db, accountId, ['unclear'], 1000))];
}

export async function loadStyleProfile(db: SupabaseClient, accountId: string): Promise<StyleProfile | null> {
  const { data } = await db.from('assistant_settings').select('style_profile').eq('account_id', accountId).maybeSingle();
  return (data?.style_profile as StyleProfile | null) ?? null;
}

export function needsStyleRefresh(p: StyleProfile | null, now = new Date()): boolean {
  return !p || !p.guide || (p.version ?? 1) < PROFILE_VERSION || now.getTime() - Date.parse(p.at) > 7 * 86400_000;
}

async function buildVoice(db: SupabaseClient, accountId: string, operatorName: string, audience: StyleAudience): Promise<VoiceProfile | null> {
  const rows = await loadPaged(db, accountId, [audience], 5000);
  if (rows.length < 20) return null;
  const stats = styleStats(rows.map((r) => r.reply));
  let guide: string | null = null;
  const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  if (config) {
    const sample = sampleForGuide(rows);
    const text = sample.map((r) => `${r.context ? `Them: ${r.context.slice(-200).replace(/\n/g, ' ')}\n` : ''}${operatorName}: ${r.reply}`).join('\n---\n');
    try {
      const r = await generateReply({ config, systemPrompt: buildGuidePrompt(operatorName, audience), messages: [{ role: 'user', content: text.slice(0, 60_000) }] });
      guide = r.text.trim().slice(0, 4000) || null;
    } catch (err) {
      console.error('[hermes/style] guide failed:', audience, (err as Error).message);
    }
  }
  return { stats, guide };
}

/** Rebuilds his client voice and his colleague voice from the sorted replies. */
export async function refreshStyleProfile(db: SupabaseClient, accountId: string, operatorName: string, now = new Date()): Promise<StyleProfile | null> {
  const [client, colleague] = await Promise.all([
    buildVoice(db, accountId, operatorName, 'client'),
    buildVoice(db, accountId, operatorName, 'colleague'),
  ]);
  if (!client) return null;
  const profile: StyleProfile = { ...client, colleague, version: PROFILE_VERSION, at: now.toISOString() };
  await db.from('assistant_settings').upsert({ account_id: accountId, style_profile: profile }, { onConflict: 'account_id' });
  return profile;
}

/** The style section shared by cover replies, drafts and follow-ups, for who they're writing to. */
export function styleSection(operatorName: string, profile: StyleProfile | null, audience: StyleAudience = 'client'): string {
  const name = operatorName.toUpperCase();
  const voice: VoiceProfile | null = audience === 'colleague' ? (profile?.colleague ?? null) : profile;
  const who = audience === 'colleague' ? 'TO OTHER AGENTS' : 'TO CLIENTS (owners, tenants, buyers, investors)';
  return [
    `HOW ${name} WRITES ${who} (this matters more than anything else: they must not be able to tell it isn't him):`,
    voice?.guide ?? '- Short, warm, direct WhatsApp messages. One question at a time.',
    voice ? `\nMEASURED FROM ${voice.stats.count} OF HIS REAL MESSAGES ${who}:\n${statsText(voice.stats)}` : '',
    audience === 'client'
      ? `\nWith clients he stays friendly but professional: no slang like "bro", "bashhh" or "legend", no swearing, no jokes at anyone's expense.`
      : '',
    `\nNEVER write like an assistant. Never use: ${AI_TELLS.map((x) => `"${x}"`).join(', ')}, em dashes (—), or formal sign-offs. If a sentence sounds like customer service, rewrite it the way ${operatorName} would text.`,
  ].join('\n');
}
