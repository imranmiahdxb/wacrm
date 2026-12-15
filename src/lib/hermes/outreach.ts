// ============================================================
// Owner outreach: the income engine.
//  - The pool (outreach_leads): owners Grok/Hercules pulls from the cold-call
//    sheet (POST /api/v1/outreach/owners), plus owners Hermes already knows:
//    St Regis / Burj Crown owners, tenancies ending in 30–120 days, quiet owners.
//  - Each morning one batch: 10 St Regis / Burj Crown, 10 expired listings,
//    5 renewals, 5 database revivals, scaled by the ramp (10 a day in week 1,
//    20 in week 2, then 30), each with a drafted first message.
//  - Nothing goes out until Imran approves that row. Approved messages leave
//    2–5 minutes apart through the reader, as him.
//  - Nobody is messaged twice within 30 days; replies land in Reply Now.
//  - Never mentions White & Co.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { dubaiIso, outreachRamp } from '@/lib/hermes/board';
import { phone9 } from '@/lib/hermes/phone9';
import { ownerOf } from '@/lib/hermes/deal-desk';

export const CATEGORIES = ['regis_crown', 'expired', 'renewal', 'revival'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_LABEL: Record<Category, string> = {
  regis_crown: 'St Regis / Burj Crown', expired: 'Expired listing', renewal: 'Upcoming renewal', revival: 'Database revival',
};
const MIX: Record<Category, number> = { regis_crown: 10, expired: 10, renewal: 5, revival: 5 };
export const COOLDOWN_DAYS = 30;
const GAP_MIN_S = 120;
const GAP_MAX_S = 300;
const FAILS_TO_PAUSE = 2;

export class OutreachError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

// ---------- pure ----------

/** 10 a day in the first week, 20 in the second, then 30. */
export function rampTarget(startedOn: string | null | undefined, today: string): number {
  return outreachRamp(startedOn ?? null, today);
}

/** The 10/10/5/5 mix scaled to the day's target. */
export function quotas(target: number): Record<Category, number> {
  const q = Object.fromEntries(CATEGORIES.map((c) => [c, Math.floor((MIX[c] * target) / 30)])) as Record<Category, number>;
  let left = target - CATEGORIES.reduce((s, c) => s + q[c], 0);
  for (const c of CATEGORIES) { if (left <= 0) break; q[c]++; left--; }
  return q;
}

export function firstName(name: string | null | undefined): string | null {
  const n = (name ?? '').replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/).find((w) => !/^(mr|mrs|ms|miss|dr|sheikh|owner|landlord)$/i.test(w));
  return n && n.length > 1 ? n[0].toUpperCase() + n.slice(1).toLowerCase() : null;
}

export interface DraftInput { category: Category; name?: string | null; building?: string | null; unit?: string | null; renewal_date?: string | null; seed?: number }

/** A short, personal first message. Two wordings per kind so a batch doesn't read like a broadcast. */
export function draftMessage(d: DraftInput): string {
  const hi = firstName(d.name) ? `Hi ${firstName(d.name)}` : 'Hi';
  const place = [d.building, d.unit].filter(Boolean).join(' ') || 'your unit';
  const bldg = d.building || 'the building';
  const v = (d.seed ?? 0) % 2;
  const month = d.renewal_date ? new Date(d.renewal_date).toLocaleString('en-GB', { month: 'long' }) : null;
  const regis = /regis/i.test(d.building ?? '');
  switch (d.category) {
    case 'regis_crown':
      return v === 0
        ? `${hi}, it's Imran, a leasing broker here in Downtown. ${regis ? "I've leased several units in St. Regis Residences recently" : "I'm one of the most active brokers in Burj Crown"} and I have tenants asking for ${bldg} right now. Is ${place} tenanted at the moment, or would you consider leasing it?`
        : `${hi}, Imran here. I work ${bldg} every week and have qualified tenants waiting for units there. Is ${place} available now or coming up soon? Happy to share what similar units have just gone for.`;
    case 'expired':
      return v === 0
        ? `${hi}, it's Imran, a Dubai leasing broker. I noticed ${place} came off the market. Is it still available? I have tenants looking in ${bldg} and could line up viewings this week.`
        : `${hi}, Imran here. Is ${place} still for rent? The listing seems to have expired, and I have a couple of tenants actively looking in ${bldg}.`;
    case 'renewal':
      return v === 0
        ? `${hi}, it's Imran. The tenancy on ${place} is coming up${month ? ` around ${month}` : ' soon'}. Are you planning to renew with the current tenant, or would you like me to check what it would rent for today?`
        : `${hi}, Imran here. With ${place} up for renewal${month ? ` in ${month}` : ' soon'}, would a quick view on today's rent be useful before you decide? I have tenants looking in ${bldg}.`;
    case 'revival':
      return v === 0
        ? `${hi}, Imran here. We were in touch a while back about ${place}. Is it still with you, and is anything changing on it this year? Happy to give you a fresh rent figure.`
        : `${hi}, it's Imran. Just checking in on ${place}: is it tenanted at the moment? Rents in ${bldg} have moved, so happy to share the latest numbers.`;
  }
}

/** Never name White & Co in a first message. */
export function mentionsCompany(text: string): boolean {
  return /white\s*(&|and)\s*co|white\s*and\s*white/i.test(text);
}

/** Seconds after the previous scheduled send: 2–5 minutes, like a person working down a list. */
export function nextSendAt(lastScheduled: number | null, now: number, rand = Math.random()): number {
  const gap = (GAP_MIN_S + Math.floor(rand * (GAP_MAX_S - GAP_MIN_S))) * 1000;
  return Math.max(now + 20_000, (lastScheduled ?? 0) + gap);
}

export function dubaiDate(now = new Date()): string {
  return dubaiIso(now)!.slice(0, 10);
}

// ---------- adding owners (from the cold-call sheet) ----------

export interface LeadInput { phone: string; name?: string | null; category: string; building?: string | null; unit?: string | null; note?: string | null; renewal_date?: string | null }

export async function addLeads(db: SupabaseClient, accountId: string, leads: LeadInput[], source = 'api'):
  Promise<{ added: number; updated: number; skipped: Array<{ phone: string; why: string }> }> {
  const acct = await ownerOf(db, accountId);
  if (!acct) throw new OutreachError('Account not found', 404);
  let added = 0, updated = 0;
  const skipped: Array<{ phone: string; why: string }> = [];
  for (const l of leads.slice(0, 500)) {
    const p9 = phone9(l.phone);
    if (!p9) { skipped.push({ phone: String(l.phone), why: 'not a phone number' }); continue; }
    if (!(CATEGORIES as readonly string[]).includes(l.category)) { skipped.push({ phone: l.phone, why: `category must be one of ${CATEGORIES.join(', ')}` }); continue; }
    if (l.renewal_date && !/^\d{4}-\d{2}-\d{2}$/.test(l.renewal_date)) { skipped.push({ phone: l.phone, why: 'renewal_date must be YYYY-MM-DD' }); continue; }
    const { data: found } = await db.from('contacts').select('id, name, contact_type, do_not_contact').eq('account_id', accountId).eq('phone9', p9).limit(1).maybeSingle();
    let contactId = found?.id as string | undefined;
    if (found?.do_not_contact) { skipped.push({ phone: l.phone, why: 'marked do not contact' }); continue; }
    if (!contactId) {
      const digits = l.phone.replace(/\D/g, '');
      const e164 = digits.startsWith('971') ? digits : digits.startsWith('00') ? digits.slice(2) : digits.startsWith('0') ? `971${digits.slice(1)}` : digits.length === 9 ? `971${digits}` : digits;
      const { data: made, error } = await db.from('contacts').insert({
        account_id: accountId, user_id: acct.owner, phone: `+${e164}`, name: l.name?.trim() || null, contact_type: 'owner',
      }).select('id').single();
      if (error || !made) { skipped.push({ phone: l.phone, why: 'could not save the contact' }); continue; }
      contactId = made.id as string;
    } else if (!found?.contact_type) {
      await db.from('contacts').update({ contact_type: 'owner', ...(found?.name ? {} : l.name ? { name: l.name.trim() } : {}) }).eq('id', contactId);
    }
    const { data: existing } = await db.from('outreach_leads').select('id').eq('account_id', accountId).eq('contact_id', contactId).eq('category', l.category).maybeSingle();
    const row = { building: l.building?.trim() || null, unit: l.unit?.toString().trim() || null, note: l.note?.trim().slice(0, 500) || null, renewal_date: l.renewal_date || null };
    if (existing) { await db.from('outreach_leads').update(row).eq('id', existing.id); updated++; }
    else { await db.from('outreach_leads').insert({ account_id: accountId, contact_id: contactId, category: l.category, source, ...row }); added++; }
  }
  return { added, updated, skipped };
}

// ---------- the pool Hermes already knows ----------

/** Owners in Hermes become leads: St Regis / Burj Crown owners, tenancies ending in 30–120 days, owners quiet for 60+ days. */
async function refreshKnownLeads(db: SupabaseClient, accountId: string, now: Date): Promise<void> {
  const soon = new Date(now.getTime() + 30 * 86400_000).toISOString().slice(0, 10);
  const later = new Date(now.getTime() + 120 * 86400_000).toISOString().slice(0, 10);
  const [{ data: units }, { data: owners }] = await Promise.all([
    db.from('units').select('building, unit_no, tenancy_end_date, owner_contact_id, tower:towers(name)').eq('account_id', accountId).not('owner_contact_id', 'is', null).limit(2000),
    db.from('contacts').select('id, conversations(last_message_at)').eq('account_id', accountId).eq('contact_type', 'owner').limit(2000),
  ]);
  const rows: Array<{ contact_id: string; category: Category; building: string | null; unit: string | null; renewal_date: string | null }> = [];
  for (const u of (units ?? []) as unknown as Array<{ building: string | null; unit_no: string | null; tenancy_end_date: string | null; owner_contact_id: string; tower: { name: string } | null }>) {
    const building = u.tower?.name ?? u.building;
    if (/regis|burj crown/i.test(building ?? '')) rows.push({ contact_id: u.owner_contact_id, category: 'regis_crown', building, unit: u.unit_no, renewal_date: null });
    if (u.tenancy_end_date && u.tenancy_end_date >= soon && u.tenancy_end_date <= later) rows.push({ contact_id: u.owner_contact_id, category: 'renewal', building, unit: u.unit_no, renewal_date: u.tenancy_end_date });
  }
  const quietBefore = now.getTime() - 60 * 86400_000;
  for (const o of (owners ?? []) as unknown as Array<{ id: string; conversations: Array<{ last_message_at: string | null }> | null }>) {
    const last = Math.max(0, ...(o.conversations ?? []).map((c) => Date.parse(c.last_message_at ?? '') || 0));
    if (last && last < quietBefore) {
      const u = (units ?? []).find((x) => (x as { owner_contact_id: string }).owner_contact_id === o.id) as { building: string | null; unit_no: string | null } | undefined;
      rows.push({ contact_id: o.id, category: 'revival', building: u?.building ?? null, unit: u?.unit_no ?? null, renewal_date: null });
    }
  }
  if (rows.length) {
    await db.from('outreach_leads').upsert(rows.map((r) => ({ account_id: accountId, source: 'hermes', ...r })), { onConflict: 'account_id,contact_id,category', ignoreDuplicates: true });
  }
}

// ---------- today's batch ----------

export interface OutreachRow {
  id: string; contact_id: string; name: string | null; phone: string | null; category: Category; category_label: string;
  building: string | null; unit: string | null; note: string | null; message: string;
  status: 'pending' | 'approved' | 'sent' | 'replied' | 'skipped' | 'failed';
  approved_at: string | null; sent_at: string | null; replied_at: string | null; scheduled_for: string | null; error: string | null;
}
export interface OutreachDay {
  date: string; target: number; ramp_note: string; paused: boolean;
  counts: Record<OutreachRow['status'], number>; done: number;
  pool: Record<Category, number>;
  rows: OutreachRow[];
}

export async function buildBatch(db: SupabaseClient, accountId: string, now = new Date()): Promise<void> {
  const today = dubaiDate(now);
  const { count } = await db.from('outreach_queue').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('batch_date', today);
  if (count) return;
  const { data: s } = await db.from('assistant_settings').select('outreach_started_on, outreach_paused').eq('account_id', accountId).maybeSingle();
  if (s?.outreach_paused) return;
  await refreshKnownLeads(db, accountId, now).catch((e) => console.error('[outreach] known leads:', e));
  const target = rampTarget(s?.outreach_started_on as string | null, today);

  const cutoff = new Date(now.getTime() - COOLDOWN_DAYS * 86400_000).toISOString();
  const [{ data: leads }, { data: recentQueue }] = await Promise.all([
    db.from('outreach_leads').select('id, contact_id, category, building, unit, note, renewal_date, created_at, contact:contacts(name, ignored, do_not_contact, conversations(last_message_at))')
      .eq('account_id', accountId).limit(5000),
    db.from('outreach_queue').select('contact_id').eq('account_id', accountId).gte('batch_date', cutoff.slice(0, 10)).in('status', ['pending', 'approved', 'sent', 'replied']),
  ]);
  const { data: openDeals } = await db.from('deals').select('contact_id').eq('account_id', accountId).eq('status', 'open').limit(2000);
  const busy = new Set([...(recentQueue ?? []).map((r) => r.contact_id as string), ...(openDeals ?? []).map((d) => d.contact_id as string)]);

  type Lead = { id: string; contact_id: string; category: Category; building: string | null; unit: string | null; note: string | null; renewal_date: string | null; created_at: string;
    contact: { name: string | null; ignored: boolean | null; do_not_contact: boolean | null; conversations: Array<{ last_message_at: string | null }> | null } | null };
  const eligible = ((leads ?? []) as unknown as Lead[]).filter((l) => {
    if (!l.contact || l.contact.ignored || l.contact.do_not_contact || busy.has(l.contact_id)) return false;
    // Anything said either way in the last 30 days: not a cold first message.
    return !(l.contact.conversations ?? []).some((c) => c.last_message_at && c.last_message_at >= cutoff);
  });
  const q = quotas(target);
  const picked: Lead[] = [];
  const used = new Set<string>();
  const take = (cat: Category, n: number) => {
    const list = eligible.filter((l) => l.category === cat && !used.has(l.contact_id))
      .sort((a, b) => cat === 'renewal' ? (a.renewal_date ?? '').localeCompare(b.renewal_date ?? '') : a.created_at.localeCompare(b.created_at));
    for (const l of list.slice(0, n)) { picked.push(l); used.add(l.contact_id); }
    return Math.min(n, list.length);
  };
  let short = 0;
  for (const c of CATEGORIES) short += q[c] - take(c, q[c]);
  // A thin category: fill the gap from the others, so the day still reaches its number.
  for (const c of CATEGORIES) if (short > 0) short -= take(c, short);
  if (!picked.length) return;

  await db.from('outreach_queue').insert(picked.map((l, i) => ({
    account_id: accountId, lead_id: l.id, contact_id: l.contact_id, batch_date: today, position: i, category: l.category,
    building: l.building, unit: l.unit,
    message: draftMessage({ category: l.category, name: l.contact?.name, building: l.building, unit: l.unit, renewal_date: l.renewal_date, seed: i }),
  })));
  if (!s?.outreach_started_on) {
    await db.from('assistant_settings').upsert({ account_id: accountId, outreach_started_on: today }, { onConflict: 'account_id' });
  }
}

/** Approved → sent / failed from the reader; sent → replied once they write back. Two failures in a day pause outreach. */
export async function syncOutreach(db: SupabaseClient, accountId: string, now = new Date()): Promise<void> {
  const since = new Date(now.getTime() - COOLDOWN_DAYS * 86400_000).toISOString().slice(0, 10);
  const { data: rows } = await db.from('outreach_queue').select('id, contact_id, status, outbox_id, sent_at, batch_date')
    .eq('account_id', accountId).gte('batch_date', since).in('status', ['approved', 'sent']).limit(1000);
  const approved = (rows ?? []).filter((r) => r.status === 'approved' && r.outbox_id);
  if (approved.length) {
    const { data: out } = await db.from('reply_outbox').select('id, status, sent_at, error').in('id', approved.map((r) => r.outbox_id as string));
    for (const o of out ?? []) {
      const r = approved.find((x) => x.outbox_id === o.id)!;
      if (o.status === 'sent') await db.from('outreach_queue').update({ status: 'sent', sent_at: o.sent_at ?? now.toISOString() }).eq('id', r.id);
      if (o.status === 'failed' || o.status === 'cancelled') await db.from('outreach_queue').update({ status: 'failed', error: (o.error as string | null) ?? 'not sent' }).eq('id', r.id);
    }
  }
  const sent = (rows ?? []).filter((r) => r.status === 'sent' && r.sent_at);
  if (sent.length) {
    const { data: chats } = await db.from('conversations').select('contact_id, last_inbound_at').eq('account_id', accountId).in('contact_id', sent.map((r) => r.contact_id as string));
    for (const r of sent) {
      const replied = (chats ?? []).find((c) => c.contact_id === r.contact_id && c.last_inbound_at && c.last_inbound_at > (r.sent_at as string));
      if (replied) await db.from('outreach_queue').update({ status: 'replied', replied_at: replied.last_inbound_at }).eq('id', r.id);
    }
  }
  const { count: fails } = await db.from('outreach_queue').select('id', { count: 'exact', head: true })
    .eq('account_id', accountId).eq('batch_date', dubaiDate(now)).eq('status', 'failed');
  if ((fails ?? 0) >= FAILS_TO_PAUSE) {
    await db.from('assistant_settings').update({ outreach_paused: true }).eq('account_id', accountId).eq('outreach_paused', false);
  }
}

export async function loadOutreachDay(db: SupabaseClient, accountId: string, now = new Date(), opts: { build?: boolean } = {}): Promise<OutreachDay> {
  if (opts.build !== false) await buildBatch(db, accountId, now);
  await syncOutreach(db, accountId, now);
  const today = dubaiDate(now);
  const [{ data: rows }, { data: s }, { data: pool }] = await Promise.all([
    db.from('outreach_queue').select('id, contact_id, category, building, unit, message, status, approved_at, sent_at, replied_at, error, outbox_id, lead:outreach_leads(note), contact:contacts(name, phone)')
      .eq('account_id', accountId).eq('batch_date', today).order('position'),
    db.from('assistant_settings').select('outreach_started_on, outreach_paused').eq('account_id', accountId).maybeSingle(),
    db.from('outreach_leads').select('category').eq('account_id', accountId).limit(10000),
  ]);
  const outboxIds = (rows ?? []).filter((r) => r.status === 'approved' && r.outbox_id).map((r) => r.outbox_id as string);
  const { data: outbox } = outboxIds.length ? await db.from('reply_outbox').select('id, send_after').in('id', outboxIds) : { data: [] };
  const list: OutreachRow[] = ((rows ?? []) as unknown as Array<Record<string, unknown> & { contact: { name: string | null; phone: string | null } | null; lead: { note: string | null } | null }>).map((r) => ({
    id: r.id as string, contact_id: r.contact_id as string, name: r.contact?.name ?? null, phone: r.contact?.phone ?? null,
    category: r.category as Category, category_label: CATEGORY_LABEL[r.category as Category], building: r.building as string | null, unit: r.unit as string | null,
    note: r.lead?.note ?? null, message: r.message as string, status: r.status as OutreachRow['status'],
    approved_at: dubaiIso(r.approved_at as string | null), sent_at: dubaiIso(r.sent_at as string | null), replied_at: dubaiIso(r.replied_at as string | null),
    scheduled_for: dubaiIso((outbox ?? []).find((o) => o.id === r.outbox_id)?.send_after as string | undefined), error: r.error as string | null,
  }));
  const counts = { pending: 0, approved: 0, sent: 0, replied: 0, skipped: 0, failed: 0 } as OutreachDay['counts'];
  for (const r of list) counts[r.status]++;
  const target = rampTarget(s?.outreach_started_on as string | null, today);
  const poolCounts = Object.fromEntries(CATEGORIES.map((c) => [c, (pool ?? []).filter((p) => p.category === c).length])) as Record<Category, number>;
  return {
    date: today, target, paused: Boolean(s?.outreach_paused),
    ramp_note: target < 30 ? `Ramping up: ${target} a day now, ${target === 10 ? '20 next week, then 30' : '30 from next week'}.` : '30 a day.',
    counts, done: counts.sent + counts.replied, pool: poolCounts, rows: list,
  };
}

// ---------- approve / edit / skip ----------

export async function approveRow(db: SupabaseClient, accountId: string, id: string, edited?: string | null, now = new Date()): Promise<{ status: string; scheduled_for: string | null }> {
  const { data: r } = await db.from('outreach_queue').select('id, contact_id, status, message, outbox_id, contact:contacts(phone, do_not_contact)').eq('account_id', accountId).eq('id', id).maybeSingle();
  if (!r) throw new OutreachError('Not found', 404);
  if (r.status !== 'pending') {
    // Idempotent: approving twice doesn't send twice.
    const { data: o } = r.outbox_id ? await db.from('reply_outbox').select('send_after').eq('id', r.outbox_id).maybeSingle() : { data: null };
    return { status: r.status as string, scheduled_for: dubaiIso(o?.send_after as string | undefined) };
  }
  const { data: s } = await db.from('assistant_settings').select('outreach_paused').eq('account_id', accountId).maybeSingle();
  if (s?.outreach_paused) throw new OutreachError('Outreach is paused after failed sends. Check the reader, then resume it on the Outreach page.', 409);
  const contact = r.contact as unknown as { phone: string | null; do_not_contact: boolean | null } | null;
  if (contact?.do_not_contact) throw new OutreachError('This owner is marked do not contact', 409);
  const phone = (contact?.phone ?? '').replace(/\D/g, '');
  if (phone.length < 8) throw new OutreachError('No phone number for this owner', 400);
  const text = (edited ?? r.message as string).trim();
  if (!text || text.length > 1000) throw new OutreachError('Message must be 1–1,000 characters');
  if (mentionsCompany(text)) throw new OutreachError("First messages don't name White & Co. Take it out and approve again.");

  // The chat to send into (new owners have none yet).
  const acct = await ownerOf(db, accountId);
  const { data: chat } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', r.contact_id).order('created_at').limit(1).maybeSingle();
  let conversationId = chat?.id as string | undefined;
  if (!conversationId) {
    const { data: made } = await db.from('conversations').insert({ account_id: accountId, user_id: acct?.owner, contact_id: r.contact_id }).select('id').single();
    conversationId = made?.id as string | undefined;
  }
  if (!conversationId) throw new OutreachError('Could not open the chat', 500);

  // Human pace: 2–5 minutes after the last one queued.
  const { data: last } = await db.from('reply_outbox').select('send_after').eq('account_id', accountId).eq('kind', 'manual')
    .in('status', ['scheduled', 'sending']).order('send_after', { ascending: false }).limit(1).maybeSingle();
  const at = new Date(nextSendAt(last ? Date.parse(last.send_after as string) : null, now.getTime()));
  const { data: out, error } = await db.from('reply_outbox').insert({
    account_id: accountId, contact_id: r.contact_id, conversation_id: conversationId, to_phone: phone, text,
    send_after: at.toISOString(), kind: 'manual',
  }).select('id').single();
  if (error || !out) throw new OutreachError('Could not queue the message', 500);
  const { data: upd } = await db.from('outreach_queue').update({ status: 'approved', approved_at: now.toISOString(), message: text, outbox_id: out.id })
    .eq('id', id).eq('status', 'pending').select('id');
  if (!upd?.length) {
    // Approved twice at once: keep the first, cancel this copy.
    await db.from('reply_outbox').update({ status: 'cancelled', error: 'approved twice' }).eq('id', out.id);
  }
  return { status: 'approved', scheduled_for: dubaiIso(at) };
}

export async function editRow(db: SupabaseClient, accountId: string, id: string, text: string): Promise<void> {
  const t = text.trim();
  if (!t || t.length > 1000) throw new OutreachError('Message must be 1–1,000 characters');
  const { data } = await db.from('outreach_queue').update({ message: t }).eq('account_id', accountId).eq('id', id).eq('status', 'pending').select('id');
  if (!data?.length) throw new OutreachError('Only a pending message can be edited', 409);
}

export async function skipRow(db: SupabaseClient, accountId: string, id: string): Promise<void> {
  const { data: r } = await db.from('outreach_queue').select('status, outbox_id').eq('account_id', accountId).eq('id', id).maybeSingle();
  if (!r) throw new OutreachError('Not found', 404);
  if (r.status === 'approved' && r.outbox_id) {
    // Not gone yet: pull it back.
    const { data: c } = await db.from('reply_outbox').update({ status: 'cancelled', error: 'skipped' }).eq('id', r.outbox_id).eq('status', 'scheduled').select('id');
    if (!c?.length) throw new OutreachError('Already sending: too late to skip', 409);
  } else if (r.status !== 'pending') throw new OutreachError(`Can't skip a ${r.status} message`, 409);
  await db.from('outreach_queue').update({ status: 'skipped' }).eq('id', id);
}

export async function setPaused(db: SupabaseClient, accountId: string, paused: boolean): Promise<void> {
  await db.from('assistant_settings').upsert({ account_id: accountId, outreach_paused: paused }, { onConflict: 'account_id' });
}
