// ============================================================
// Money Board: one card per deal or lead, in five columns.
//   Reply Now → Viewing Booked → Offer / Negotiating → Agreed / Contracts → Paid
// Reply Now is worked out from WhatsApp: their message was last and he hasn't answered.
// Cash (paid this month) and pipeline (weighted Agreed 80% + Offer 40%) are kept apart.
// The screen and Hercules's API both read loadBoard(), so the numbers always match.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { dealCommission, ruleOf } from '@/lib/commission';

export const COLUMNS = ['reply_now', 'viewing', 'offer', 'agreed', 'paid'] as const;
export type BoardColumn = (typeof COLUMNS)[number];
export const COLUMN_LABEL: Record<BoardColumn, string> = {
  reply_now: 'Reply Now',
  viewing: 'Viewing Booked',
  offer: 'Offer / Negotiating',
  agreed: 'Agreed / Contracts',
  paid: 'Paid',
};
export const WEIGHT = { agreed: 0.8, offer: 0.4 } as const;
export const REPLY_LOOKBACK_DAYS = 30;
const BUSINESS_TYPES = new Set(['owner', 'tenant', 'buyer', 'investor', 'agent']);

export interface BoardCard {
  id: string;
  deal_id: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  column: BoardColumn;
  stage: string | null;
  pipeline: string | null;
  name: string;
  phone: string | null;
  contact_type: string | null;
  unit: string | null;
  value: number | null;
  est_commission: number;
  last_msg_text: string | null;
  last_msg_at: string | null;
  last_msg_from: 'them' | 'me' | null;
  wait_hours: number | null;
  next_action: string | null;
  next_action_due: string | null;
  salesforce_enquiry_id: string | null;
  amount_received: number | null;
  paid_at: string | null;
}

export interface BoardSummary {
  cash_this_month: number;
  cash_target: number;
  pipeline_weighted: number;
  pipeline_agreed_weighted: number;
  pipeline_offer_weighted: number;
  replies_owed: number;
  outreach_done_today: number;
  outreach_target: number;
  month_start: string;
  generated_at: string;
}

export interface Board {
  columns: Record<BoardColumn, BoardCard[]>;
  summary: BoardSummary;
}

// ---------- pure helpers ----------

const DUBAI_MS = 4 * 3600_000;

/** ISO time with the Dubai offset: 2026-12-15T09:30:00+04:00. */
export function dubaiIso(t: string | number | Date | null | undefined): string | null {
  if (t === null || t === undefined || t === '') return null;
  const ms = typeof t === 'number' ? t : new Date(t).getTime();
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + DUBAI_MS).toISOString().replace(/\.\d{3}Z$/, '+04:00');
}

/** Midnight on the 1st of this month, Dubai time, as a UTC instant. */
export function dubaiMonthStart(now = new Date()): Date {
  const d = new Date(now.getTime() + DUBAI_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) - DUBAI_MS);
}

/** Midnight today, Dubai time, as a UTC instant. */
export function dubaiDayStart(now = new Date()): Date {
  const d = new Date(now.getTime() + DUBAI_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - DUBAI_MS);
}

/** Which column a deal stage belongs in (null = not on the board unless a reply is owed). */
export function columnForStage(stage: string | null | undefined): Exclude<BoardColumn, 'reply_now' | 'paid'> | null {
  const s = (stage ?? '').toLowerCase();
  if (s === 'viewing') return 'viewing';
  if (s === 'offer') return 'offer';
  if (/^(agreed|contract|mou|transfer|moved in|completed)/.test(s)) return 'agreed';
  return null;
}

/** A closing "ok thanks" / 👍 from them doesn't need an answer. */
export function isAck(text: string | null | undefined): boolean {
  const t = (text ?? '').trim().toLowerCase();
  if (!t) return false;
  return /^(ok(ay)?|okk+|k|kk|thanks?( you)?( so much)?( bro| habibi)?|thank you|thx|ty|tq|noted|sure|great|perfect|cool|done|alright|np|no problem|welcome|you'?re welcome|👍|🙏|👌|❤️|😊|🙂)[\s!.,🙏👍👌😊🙂❤️]*$/u.test(t);
}

export interface ChatTimes {
  last_inbound_at?: string | null;
  last_reply_at?: string | null;
  reply_cleared_at?: string | null;
  last_message_text?: string | null;
}

/** Their message was last, he hasn't answered or cleared it, and it isn't just "thanks". */
export function replyOwed(c: ChatTimes, now = Date.now()): boolean {
  if (!c.last_inbound_at) return false;
  const inbound = Date.parse(c.last_inbound_at);
  if (now - inbound > REPLY_LOOKBACK_DAYS * 86400_000) return false;
  const answered = Math.max(Date.parse(c.last_reply_at ?? '') || 0, Date.parse(c.reply_cleared_at ?? '') || 0);
  if (answered >= inbound) return false;
  return !isAck(c.last_message_text);
}

/** "waiting 2d 4h" / "waiting 35m". */
export function waitLabel(hours: number | null | undefined): string | null {
  if (hours === null || hours === undefined || hours < 0) return null;
  const mins = Math.round(hours * 60);
  if (mins < 60) return `waiting ${mins}m`;
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  return d ? `waiting ${d}d ${h}h` : `waiting ${h}h`;
}

/** Reply Now order: most commission first, then the longest wait. */
export function sortReplyNow(a: BoardCard, b: BoardCard): number {
  return b.est_commission - a.est_commission || (b.wait_hours ?? 0) - (a.wait_hours ?? 0);
}

export function weighted(cards: BoardCard[], column: 'agreed' | 'offer'): number {
  return Math.round(cards.filter((c) => c.column === column).reduce((s, c) => s + c.est_commission, 0) * WEIGHT[column]);
}

// ---------- loading ----------

type ContactRow = {
  id: string; name: string | null; phone: string | null; contact_type: string | null;
  lead_info?: { enquired_about?: string | null } | null; salesforce_enquiry_id?: string | null;
  ignored?: boolean | null; do_not_contact?: boolean | null;
};
type ChatRow = ChatTimes & { id: string; contact_id: string; last_message_at: string | null; contact?: ContactRow | null };
type DealRow = {
  id: string; title: string | null; value: number | null; commission_override: number | null; unit_label: string | null;
  next_action: string | null; salesforce_enquiry_id: string | null; amount_received: number | null; paid_at: string | null;
  conversation_id: string | null; contact_id: string | null; status: string | null; updated_at: string | null;
  stage: { name: string } | null;
  pipeline: { name: string; commission_pct: number | null; commission_min: number | null } | null;
  contact: ContactRow | null;
};

const CONTACT_COLS = 'id, name, phone, contact_type, lead_info, salesforce_enquiry_id, ignored, do_not_contact';
const CHAT_COLS = `id, contact_id, last_message_text, last_message_at, last_inbound_at, last_reply_at, reply_cleared_at`;

export async function loadBoard(db: SupabaseClient, accountId: string, now = new Date()): Promise<Board> {
  const nowMs = now.getTime();
  const monthStart = dubaiMonthStart(now);
  const since = new Date(nowMs - REPLY_LOOKBACK_DAYS * 86400_000).toISOString();

  const [dealsRes, owedRes, settingsRes, outreachCount] = await Promise.all([
    db.from('deals')
      .select(`id, title, value, commission_override, unit_label, next_action, salesforce_enquiry_id, amount_received, paid_at, conversation_id, contact_id, status, updated_at,
        stage:pipeline_stages(name), pipeline:pipelines(name, commission_pct, commission_min), contact:contacts!deals_contact_id_fkey(${CONTACT_COLS})`)
      .eq('account_id', accountId)
      .or(`paid_at.is.null,paid_at.gte.${monthStart.toISOString()}`)
      .limit(1000),
    db.from('conversations')
      .select(`${CHAT_COLS}, contact:contacts(${CONTACT_COLS})`)
      .eq('account_id', accountId)
      .neq('status', 'closed')
      .gte('last_inbound_at', since)
      .limit(1000),
    db.from('assistant_settings').select('cash_target, outreach_started_on').eq('account_id', accountId).maybeSingle(),
    countOutreachToday(db, accountId, now),
  ]);
  const deals = ((dealsRes.data ?? []) as unknown as DealRow[]).filter((d) => d.status !== 'lost' && d.stage?.name !== 'Lost');
  const owedChats = ((owedRes.data ?? []) as unknown as ChatRow[]).filter((c) => replyOwed(c, nowMs));

  // Chats and next jobs for everyone on the board.
  const dealContactIds = [...new Set(deals.map((d) => d.contact_id).filter(Boolean))] as string[];
  const allContactIds = [...new Set([...dealContactIds, ...owedChats.map((c) => c.contact_id)])];
  const [dealChatsRes, jobsRes] = await Promise.all([
    dealContactIds.length
      ? db.from('conversations').select(CHAT_COLS).eq('account_id', accountId).in('contact_id', dealContactIds).limit(2000)
      : Promise.resolve({ data: [] }),
    allContactIds.length
      ? db.from('tasks').select('contact_id, title, due_at').eq('status', 'open').in('contact_id', allContactIds)
          .order('due_at', { ascending: true, nullsFirst: false }).limit(2000)
      : Promise.resolve({ data: [] }),
  ]);
  const chatByContact = new Map<string, ChatRow>();
  for (const c of [...((dealChatsRes.data ?? []) as ChatRow[]), ...owedChats]) {
    const prev = chatByContact.get(c.contact_id);
    if (!prev || (c.last_message_at ?? '') > (prev.last_message_at ?? '')) chatByContact.set(c.contact_id, c);
  }
  const jobByContact = new Map<string, { title: string; due_at: string | null }>();
  for (const j of (jobsRes.data ?? []) as Array<{ contact_id: string; title: string; due_at: string | null }>) {
    if (!jobByContact.has(j.contact_id)) jobByContact.set(j.contact_id, j);
  }

  const owedContacts = new Set(owedChats.map((c) => c.contact_id));
  const cards: BoardCard[] = [];
  const onBoardContacts = new Set<string>();

  const chatBits = (contactId: string | null) => {
    const chat = contactId ? chatByContact.get(contactId) : undefined;
    if (!chat) return { conversation_id: null, last_msg_text: null, last_msg_at: null, last_msg_from: null, wait_hours: null };
    const inbound = Date.parse(chat.last_inbound_at ?? '') || 0;
    const reply = Date.parse(chat.last_reply_at ?? '') || 0;
    const fromThem = inbound > 0 && inbound >= reply;
    return {
      conversation_id: chat.id,
      last_msg_text: chat.last_message_text ?? null,
      last_msg_at: dubaiIso(chat.last_message_at),
      last_msg_from: (inbound || reply ? (fromThem ? 'them' : 'me') : null) as 'them' | 'me' | null,
      wait_hours: contactId && owedContacts.has(contactId) ? Math.round(((nowMs - inbound) / 3600_000) * 10) / 10 : null,
    };
  };
  const jobBits = (contactId: string | null, own: string | null) => {
    const j = contactId ? jobByContact.get(contactId) : undefined;
    return { next_action: own || j?.title || null, next_action_due: own ? null : dubaiIso(j?.due_at) };
  };

  // Deals: the most valuable deal per person takes the Reply Now slot when a reply is owed.
  const sorted = [...deals].sort((a, b) =>
    dealCommission(b.value, ruleOf(b.pipeline), b.commission_override) - dealCommission(a.value, ruleOf(a.pipeline), a.commission_override));
  const replySlotTaken = new Set<string>();
  for (const d of sorted) {
    const stageCol = columnForStage(d.stage?.name);
    const paidThisMonth = Boolean(d.paid_at && Date.parse(d.paid_at) >= monthStart.getTime());
    if (d.paid_at && !paidThisMonth) continue;
    let column: BoardColumn | null = paidThisMonth ? 'paid' : stageCol;
    if (!paidThisMonth && d.contact_id && owedContacts.has(d.contact_id) && !replySlotTaken.has(d.contact_id) && !d.contact?.ignored) {
      column = 'reply_now';
      replySlotTaken.add(d.contact_id);
    }
    if (!column) continue;
    if (d.contact_id) onBoardContacts.add(d.contact_id);
    cards.push({
      id: d.id,
      deal_id: d.id,
      contact_id: d.contact_id,
      column,
      stage: d.stage?.name ?? null,
      pipeline: d.pipeline?.name ?? null,
      name: d.contact?.name || d.contact?.phone || d.title || 'Unknown',
      phone: d.contact?.phone ?? null,
      contact_type: d.contact?.contact_type ?? null,
      unit: d.unit_label || d.contact?.lead_info?.enquired_about || null,
      value: d.value === null ? null : Number(d.value),
      est_commission: Math.round(dealCommission(d.value, ruleOf(d.pipeline), d.commission_override)),
      ...chatBits(d.contact_id),
      ...jobBits(d.contact_id, d.next_action),
      salesforce_enquiry_id: d.salesforce_enquiry_id || d.contact?.salesforce_enquiry_id || null,
      amount_received: d.amount_received === null ? null : Number(d.amount_received),
      paid_at: dubaiIso(d.paid_at),
    });
  }

  // Leads with no deal yet: business chats only (family and friends stay off the board).
  for (const c of owedChats) {
    if (onBoardContacts.has(c.contact_id)) continue;
    const ct = c.contact;
    if (!ct || ct.ignored || ct.do_not_contact) continue;
    if (!BUSINESS_TYPES.has(ct.contact_type ?? '')) continue;
    onBoardContacts.add(c.contact_id);
    cards.push({
      id: `c:${c.contact_id}`,
      deal_id: null,
      contact_id: c.contact_id,
      column: 'reply_now',
      stage: null,
      pipeline: null,
      name: ct.name || ct.phone || 'Unknown',
      phone: ct.phone,
      contact_type: ct.contact_type,
      unit: ct.lead_info?.enquired_about ?? null,
      value: null,
      est_commission: 0,
      ...chatBits(c.contact_id),
      ...jobBits(c.contact_id, null),
      salesforce_enquiry_id: ct.salesforce_enquiry_id ?? null,
      amount_received: null,
      paid_at: null,
    });
  }

  const columns = Object.fromEntries(COLUMNS.map((k) => [k, [] as BoardCard[]])) as Record<BoardColumn, BoardCard[]>;
  for (const c of cards) columns[c.column].push(c);
  columns.reply_now.sort(sortReplyNow);
  for (const k of ['viewing', 'offer', 'agreed'] as const) columns[k].sort((a, b) => b.est_commission - a.est_commission);
  columns.paid.sort((a, b) => (b.paid_at ?? '').localeCompare(a.paid_at ?? ''));

  const agreedW = weighted(cards, 'agreed');
  const offerW = weighted(cards, 'offer');
  return {
    columns,
    summary: {
      cash_this_month: Math.round(columns.paid.reduce((s, c) => s + (c.amount_received ?? 0), 0)),
      cash_target: Number((settingsRes.data as { cash_target?: number } | null)?.cash_target ?? 50000),
      pipeline_weighted: agreedW + offerW,
      pipeline_agreed_weighted: agreedW,
      pipeline_offer_weighted: offerW,
      replies_owed: columns.reply_now.length,
      outreach_done_today: outreachCount,
      outreach_target: outreachRamp((settingsRes.data as { outreach_started_on?: string | null } | null)?.outreach_started_on ?? null, dubaiIso(now)!.slice(0, 10)),
      month_start: dubaiIso(monthStart)!,
      generated_at: dubaiIso(now)!,
    },
  };
}

/** Owner outreach ramps 10 → 20 → 30 a day from its first batch (same rule as outreach.rampTarget). */
export function outreachRamp(startedOn: string | null, today: string): number {
  if (!startedOn) return 10;
  const days = Math.floor((Date.parse(today) - Date.parse(startedOn)) / 86400_000);
  return days < 7 ? 10 : days < 14 ? 20 : 30;
}

/** Owners messaged today from the outreach queue (sent, or already replied). */
async function countOutreachToday(db: SupabaseClient, accountId: string, now: Date): Promise<number> {
  const { count, error } = await db.from('outreach_queue').select('id', { count: 'exact', head: true })
    .eq('account_id', accountId).eq('batch_date', dubaiIso(now)!.slice(0, 10)).in('status', ['sent', 'replied']);
  return error ? 0 : count ?? 0;
}
