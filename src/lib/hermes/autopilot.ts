// ============================================================
// Autopilot: Hermes staying on top of the CRM by itself.
//
// 1. Matching. A unit arrives (an owner or agent shares it) → the
//    clients it suits get a "Send … to …" job with the message
//    ready. A client's search arrives → the available units that
//    suit them get the same. One job per unit and client, ever.
// 2. Deals keep moving. Each stage has a time limit; a deal sitting
//    past it (no stage change and no message) gets one chase job.
// 3. The brief. 08:00: today's viewings, who's waiting, stuck deals,
//    move-ins coming up. 19:00: a short wrap. In the CRM bell and as
//    a note in his WhatsApp "Message yourself" chat.
// No AI calls here: cheap enough to run every tick.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { samePlace } from './market';
import { HOT_PREFIX } from './hot-alert';
import { localToUtcIso } from './tasks';

// ------------------------------------------------------------
// 1. Matching
// ------------------------------------------------------------

export interface MatchUnit {
  id: string;
  building: string;
  unit_no: string;
  community: string | null;
  beds: number | null;
  status: string;
  asking_rent: number | null;
  asking_price: number | null;
  furnished: boolean | null;
}

export interface MatchReq {
  id: string;
  contact_id: string;
  kind: 'rent' | 'buy';
  buildings: string[];
  communities: string[];
  beds_min: number | null;
  beds_max: number | null;
  budget_max: number | null;
}

const MAX_PER_UNIT = 5;
const MAX_PER_CLIENT = 3;

function placeFits(r: MatchReq, u: MatchUnit): boolean {
  const wanted = [...r.buildings, ...r.communities];
  if (!wanted.length) return false; // a search with no place is too vague to send units on
  const at = [u.building, ...(u.community ? [u.community] : [])];
  return wanted.some((w) => at.some((a) => samePlace(w, a)));
}

/** Pure: does this unit suit this search? Budget allows a 5% stretch. */
export function fits(r: MatchReq, u: MatchUnit): boolean {
  if (!['listed', 'vacant'].includes(u.status)) return false;
  if (!placeFits(r, u)) return false;
  if (u.beds !== null && ((r.beds_min !== null && u.beds < r.beds_min) || (r.beds_max !== null && u.beds > r.beds_max))) return false;
  const ask = r.kind === 'rent' ? u.asking_rent : u.asking_price;
  if (r.kind === 'rent' && u.asking_rent === null && u.asking_price !== null) return false; // a sale listing
  if (r.kind === 'buy' && u.asking_price === null && u.asking_rent !== null) return false; // a rental
  if (ask !== null && r.budget_max !== null && ask > r.budget_max * 1.05) return false;
  return true;
}

function bedsLabel(beds: number | null): string {
  if (beds === null) return '';
  return beds === 0 ? 'studio' : `${beds % 1 ? beds : Math.round(beds)}BR`;
}

function money(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0)}M` : `${Math.round(n / 1000)}k`;
}

/** Pure: a short WhatsApp to the client about this unit (his casual client tone, no brand). */
export function matchDraft(firstName: string | null, u: MatchUnit, kind: 'rent' | 'buy'): string {
  const what = [bedsLabel(u.beds), u.furnished === true ? 'furnished' : u.furnished === false ? 'unfurnished' : ''].filter(Boolean).join(' ');
  const price = kind === 'rent' ? (u.asking_rent ? ` at ${money(u.asking_rent)}/yr` : '') : (u.asking_price ? ` at AED ${money(u.asking_price)}` : '');
  const hi = firstName ? `Hi ${firstName}, ` : 'Hi, ';
  return `${hi}a ${what ? `${what} ` : ''}in ${u.building} just came up${price}. Fits what you're after — want me to send details or book a viewing?`.replace(/\s+/g, ' ');
}

function firstName(name: string | null): string | null {
  const f = (name ?? '').trim().split(/\s+/)[0];
  return f && !/\d/.test(f) ? f : null;
}

async function matchJob(db: SupabaseClient, accountId: string, r: MatchReq, u: MatchUnit, client: { name: string | null; phone: string | null }): Promise<boolean> {
  const key = `match|${u.id}|${r.id}`;
  const { data: had } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).limit(1).maybeSingle();
  if (had) return false;
  const who = client.name || client.phone || 'client';
  const ask = r.kind === 'rent' ? u.asking_rent : u.asking_price;
  await db.from('tasks').insert({
    account_id: accountId, contact_id: r.contact_id, unit_id: u.id, type: 'whatsapp', source: 'assistant', priority: 2,
    title: `Send ${u.building} ${u.unit_no} to ${who}`,
    reason: `Matches their search: ${[bedsLabel(u.beds), ask ? `${money(ask)}${r.kind === 'rent' ? '/yr' : ''}` : null, r.budget_max ? `budget ${money(r.budget_max)}` : null].filter(Boolean).join(' · ')}.`,
    draft_message: matchDraft(firstName(client.name), u, r.kind),
    due_at: new Date().toISOString(), plan_key: key,
  });
  return true;
}

const UNIT_COLS = 'id, building, unit_no, community, beds, status, asking_rent, asking_price, furnished';
const REQ_COLS = 'id, contact_id, kind, buildings, communities, beds_min, beds_max, budget_max, contact:contacts!inner(name, phone, ignored, contact_type)';

/** A unit was shared or updated: find the clients it suits. */
export async function matchUnit(db: SupabaseClient, accountId: string, unitId: string, sharedBy: string | null): Promise<number> {
  const { data: u } = await db.from('units').select(UNIT_COLS).eq('account_id', accountId).eq('id', unitId).maybeSingle();
  if (!u) return 0;
  const { data: reqs } = await db.from('requirements').select(REQ_COLS).eq('account_id', accountId).eq('status', 'active').not('contact_id', 'is', null).limit(300);
  let made = 0;
  for (const r of (reqs ?? []) as unknown as (MatchReq & { contact: { name: string | null; phone: string | null; ignored: boolean; contact_type: string | null } })[]) {
    if (made >= MAX_PER_UNIT) break;
    if (r.contact_id === sharedBy || r.contact?.ignored || r.contact?.contact_type === 'agent' || r.contact?.contact_type === 'other') continue;
    if (fits(r, u as MatchUnit) && (await matchJob(db, accountId, r, u as MatchUnit, r.contact))) made++;
  }
  return made;
}

/** A client's search was filed or changed: find the available units that suit them. */
export async function matchClient(db: SupabaseClient, accountId: string, contactId: string): Promise<number> {
  const { data: reqs } = await db.from('requirements').select(REQ_COLS).eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'active');
  const { data: units } = await db.from('units').select(UNIT_COLS).eq('account_id', accountId).in('status', ['listed', 'vacant']).order('updated_at', { ascending: false }).limit(400);
  let made = 0;
  for (const r of (reqs ?? []) as unknown as (MatchReq & { contact: { name: string | null; phone: string | null; ignored: boolean; contact_type: string | null } })[]) {
    if (r.contact?.ignored || r.contact?.contact_type === 'agent' || r.contact?.contact_type === 'other') continue;
    // Not the units they own themselves.
    const { data: own } = await db.from('contact_units').select('unit_id').eq('account_id', accountId).eq('contact_id', contactId);
    const mine = new Set((own ?? []).map((x) => x.unit_id as string));
    for (const u of (units ?? []) as MatchUnit[]) {
      if (made >= MAX_PER_CLIENT) break;
      if (!mine.has(u.id) && fits(r, u) && (await matchJob(db, accountId, r, u, r.contact))) made++;
    }
  }
  return made;
}

/** Daily: every client search against the units on the books (new units since yesterday, changed searches). */
export async function rematchAll(db: SupabaseClient, accountId: string): Promise<number> {
  const { data: reqs } = await db.from('requirements').select('contact_id').eq('account_id', accountId).eq('status', 'active').not('contact_id', 'is', null).limit(300);
  let made = 0;
  for (const id of new Set((reqs ?? []).map((r) => r.contact_id as string))) made += await matchClient(db, accountId, id);
  return made;
}

// ------------------------------------------------------------
// 2. Deals keep moving
// ------------------------------------------------------------

/** Days a deal may sit at a stage (no stage change, no message) before a chase. */
export const STAGE_DAYS: Record<string, number> = {
  'New enquiry': 2, Viewing: 2, Offer: 1, Agreed: 2, 'Contract & Ejari': 3,
  Enquiry: 3, 'MOU / Form F': 5, Transfer: 7,
};

export const STAGE_NUDGE: Record<string, string> = {
  'New enquiry': 'Send options or book a viewing.',
  Enquiry: 'Send options or book a viewing.',
  Viewing: 'Get feedback on the viewing and push for an offer.',
  Offer: 'Chase the other side for an answer on the offer.',
  Agreed: 'Get the contract, cheques and deposit moving.',
  'Contract & Ejari': 'Chase signatures, cheques and Ejari.',
  'MOU / Form F': 'Chase the signed MOU / Form F and deposit.',
  Transfer: 'Check NOC and transfer appointment.',
};

/** Pure: is the deal stuck, and for how many days? */
export function stuckFor(stage: string, lastMove: number, now: number): number | null {
  const limit = STAGE_DAYS[stage];
  if (!limit) return null;
  const days = Math.floor((now - lastMove) / 86400_000);
  return days >= limit ? days : null;
}

export async function chaseStuckDeals(db: SupabaseClient, accountId: string, now = new Date()): Promise<number> {
  const { data: deals } = await db.from('deals')
    .select('id, title, contact_id, updated_at, stage:pipeline_stages(name), conversation:conversations(last_message_at), contact:contacts!deals_contact_id_fkey(name, phone, ignored)')
    .eq('account_id', accountId).eq('status', 'open').limit(300);
  let made = 0;
  for (const d of (deals ?? []) as unknown as { id: string; title: string; contact_id: string | null; updated_at: string; stage: { name: string } | null; conversation: { last_message_at: string | null } | null; contact: { name: string | null; phone: string | null; ignored: boolean } | null }[]) {
    const stage = d.stage?.name ?? '';
    if (!d.contact_id || d.contact?.ignored) continue;
    const last = Math.max(Date.parse(d.updated_at), d.conversation?.last_message_at ? Date.parse(d.conversation.last_message_at) : 0);
    const days = stuckFor(stage, last, now.getTime());
    if (days === null) continue;
    const key = `stuck|${d.id}|${stage}`;
    const { data: had } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).limit(1).maybeSingle();
    if (had) continue;
    const who = d.contact?.name || d.contact?.phone || 'client';
    await db.from('tasks').insert({
      account_id: accountId, contact_id: d.contact_id, deal_id: d.id, type: 'chase', source: 'assistant', priority: stage === 'Offer' ? 1 : 2,
      title: `Stuck at ${stage}: ${who}`, reason: `${d.title} has sat at ${stage} for ${days} days. ${STAGE_NUDGE[stage] ?? ''}`.trim(),
      due_at: now.toISOString(), plan_key: key,
    });
    made++;
  }
  return made;
}

// ------------------------------------------------------------
// 3. The brief
// ------------------------------------------------------------

export const BRIEF_PREFIX = '☀️ Hermes';

export interface BriefData {
  kind: 'morning' | 'evening';
  viewings: { time: string; who: string; place: string }[];
  waiting: string[];   // people waiting on a reply / hot
  stuck: string[];
  moveIns: string[];   // move-in check-ins today
  promises?: string[]; // what he said he'd do, due today
  aftercare?: string[]; // owners and tenants to look after
  doneToday: number;
  openCount: number;
  tomorrowViewings: number;
}

/** Pure: the brief as a short WhatsApp note. */
export function briefText(b: BriefData): string {
  const lines: string[] = [];
  if (b.kind === 'morning') {
    lines.push(`${BRIEF_PREFIX} · morning brief`);
    if (b.promises?.length) lines.push(`🤝 You said you'd: ${b.promises.slice(0, 6).join('; ')}${b.promises.length > 6 ? ` +${b.promises.length - 6}` : ''}`);
    lines.push(b.viewings.length ? `📍 Viewings: ${b.viewings.map((v) => `${v.time} ${v.place} (${v.who})`).join('; ')}` : '📍 No viewings booked today');
    if (b.waiting.length) lines.push(`💬 Waiting on you: ${b.waiting.slice(0, 6).join(', ')}${b.waiting.length > 6 ? ` +${b.waiting.length - 6}` : ''}`);
    if (b.stuck.length) lines.push(`⏳ Stuck deals: ${b.stuck.slice(0, 5).join(', ')}`);
    if (b.moveIns.length) lines.push(`🏠 Move-in check-ins: ${b.moveIns.join(', ')}`);
    if (b.aftercare?.length) lines.push(`🤍 Aftercare: ${b.aftercare.slice(0, 5).join(', ')}`);
    lines.push(`${b.openCount} jobs due today. Open Hermes on your phone to swipe through.`);
  } else {
    lines.push(`${BRIEF_PREFIX} · evening wrap`);
    lines.push(`✅ ${b.doneToday} done today · ${b.openCount} still open`);
    if (b.promises?.length) lines.push(`🤝 Promises still open: ${b.promises.slice(0, 5).join('; ')}`);
    if (b.waiting.length) lines.push(`💬 Still waiting on you: ${b.waiting.slice(0, 5).join(', ')}`);
    lines.push(b.tomorrowViewings ? `📍 Tomorrow: ${b.tomorrowViewings} viewing${b.tomorrowViewings > 1 ? 's' : ''}` : '📍 No viewings tomorrow yet');
  }
  return lines.join('\n');
}

export async function sendBrief(db: SupabaseClient, accountId: string, kind: 'morning' | 'evening', timezone: string, now = new Date(), extra: string[] = []): Promise<void> {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const start = localToUtcIso(day, '00:00', timezone);
  const end = new Date(Date.parse(start) + 86400_000).toISOString();
  const end2 = new Date(Date.parse(start) + 2 * 86400_000).toISOString();
  const hm = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  const [{ data: due }, { count: doneToday }, { data: tomorrow }] = await Promise.all([
    db.from('tasks').select('title, type, due_at, plan_key, contact:contacts(name, phone)').eq('account_id', accountId).eq('status', 'open').lt('due_at', end).limit(300),
    db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'done').gte('completed_at', start),
    db.from('tasks').select('id').eq('account_id', accountId).eq('status', 'open').eq('type', 'viewing').gte('due_at', end).lt('due_at', end2),
  ]);
  type Row = { title: string; type: string; due_at: string; plan_key: string | null; contact: { name: string | null; phone: string | null } | null };
  const rows = (due ?? []) as unknown as Row[];
  const who = (r: Row) => r.contact?.name || r.contact?.phone || '?';
  const uniq = (xs: string[]) => [...new Set(xs)];
  const b: BriefData = {
    kind,
    viewings: rows.filter((r) => r.type === 'viewing' && r.due_at >= start).map((r) => ({ time: hm(r.due_at), who: who(r), place: r.title.replace(/^Viewing:\s*/, '') })),
    waiting: uniq(rows.filter((r) => r.title.startsWith('Reply to') || r.title.includes('🔥')).map(who)),
    stuck: uniq(rows.filter((r) => (r.plan_key ?? '').startsWith('stuck|')).map(who)),
    moveIns: uniq(rows.filter((r) => (r.plan_key ?? '').startsWith('movein|')).map(who)),
    promises: rows.filter((r) => (r.plan_key ?? '').startsWith('promise|')).map((r) => r.title.replace(/^You told /, '')),
    aftercare: uniq(rows.filter((r) => (r.plan_key ?? '').startsWith('care|')).map(who)),
    doneToday: doneToday ?? 0,
    openCount: rows.length,
    tomorrowViewings: (tomorrow ?? []).length,
  };
  const text = [briefText(b), ...extra].join('\n');
  await deliverNote(db, accountId, kind === 'morning' ? '☀️ Morning brief' : '🌙 Evening wrap', text, now);
}

/** A note to him: the CRM bell, and his WhatsApp "Message yourself" chat. */
export async function deliverNote(db: SupabaseClient, accountId: string, title: string, text: string, now = new Date()): Promise<void> {
  const [{ data: s }, { data: acct }] = await Promise.all([
    db.from('assistant_settings').select('operator_phone').eq('account_id', accountId).maybeSingle(),
    db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle(),
  ]);
  if (acct?.owner_user_id) {
    await db.from('notifications').insert({
      account_id: accountId, user_id: acct.owner_user_id, type: 'brief',
      title, body: text.split('\n').slice(1).join('\n').slice(0, 1000),
    }).then(({ error }) => error && console.error('[autopilot] brief bell:', error.message));
  }
  const own = String(s?.operator_phone ?? '').replace(/\D/g, '');
  if (own.length >= 8) {
    const { data: me } = await db.from('contacts').select('id').eq('account_id', accountId).in('phone', [`+${own}`, own]).limit(1).maybeSingle();
    const { data: conv } = me ? await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', me.id).limit(1).maybeSingle() : { data: null };
    if (me && conv) {
      await db.from('reply_outbox').insert({ account_id: accountId, contact_id: me.id, conversation_id: conv.id, to_phone: own, text, send_after: now.toISOString(), kind: 'manual' })
        .then(({ error }) => error && console.error('[autopilot] brief note:', error.message));
    }
  }
}

/** Pure: the notes Hermes writes to him, whose copies coming back are not instructions. */
export function isOwnNote(text: string | null | undefined): boolean {
  const t = text ?? '';
  return t.startsWith(HOT_PREFIX) || t.startsWith(BRIEF_PREFIX);
}
