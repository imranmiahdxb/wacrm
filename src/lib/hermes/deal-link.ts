// ============================================================
// Deal link: one transaction, both sides.
//
// A rental is one deal with a tenant and an owner (a sale: buyer and
// seller). Hermes files each chat on its own, so the owner's chat and
// the tenant's chat can each grow a deal. This marries them:
//  - the same document (contract, Ejari, MOU, Form F…) sent by Imran
//    to two people, one tenant-side and one owner-side → same deal;
//  - an owner's deal and a tenant's deal on the same unit → same deal.
// The tenant's deal stays (the owner becomes its counterparty); the
// owner's copy is folded in, keeping the furthest stage. Once a deal on
// a unit is agreed, other people chasing that unit stay leads: their
// deal goes back to the first stage with a "find them another unit" job.
// Each link leaves a "Check deal" card so he can correct it.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

const BUYER_SIDE = new Set(['tenant', 'buyer', 'investor']);
const OWNER_SIDE = new Set(['owner']);
const CLOSED_STAGES = new Set(['Agreed', 'Contract & Ejari', 'Moved in', 'MOU / Form F', 'Transfer', 'Completed']);

/** Pure: a document name as people send it ("Tenancy Contract 2304 (1).pdf" → "tenancy contract 2304"). */
export function normDoc(name: string | null | undefined): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/\.(pdf|docx?|jpe?g|png|heic)$/i, '')
    .replace(/\(\d+\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(copy|final|signed|v\d+)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pure: is this a deal document worth marrying on (not "photo", not a 4-letter name)? */
export function isDealDoc(norm: string): boolean {
  return norm.length >= 6 && /(contract|tenancy|ejari|mou|form ?[af]\b|agreement|noc|lease|addendum|offer|booking)/.test(norm);
}

/** Pure: the same unit? Same unit number and, if both name a building, a shared building word. */
export function sameUnit(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const nums = (s: string) => new Set((s.match(/\d{3,5}/g) ?? []));
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4 && !['tower', 'residence', 'residences', 'building', 'apartment'].includes(w)));
  const na = nums(a);
  if (![...nums(b)].some((n) => na.has(n))) return false;
  const [small, big] = [words(a), words(b)].sort((x, y) => x.size - y.size);
  return !small.size || [...small].every((w) => big.has(w)); // "Vida 1601" ~ "Vida Residence Dubai Mall 1601", not "Burj Vista" ~ "Burj Crown"
}

interface DealRow { id: string; contact_id: string | null; counterparty_contact_id: string | null; pipeline_id: string; stage_id: string; status: string; value: number | null; unit_label: string | null; title: string }

async function stageIndex(db: SupabaseClient, stageId: string): Promise<{ position: number; name: string; pipeline_id: string } | null> {
  const { data } = await db.from('pipeline_stages').select('position, name, pipeline_id').eq('id', stageId).maybeSingle();
  return data as { position: number; name: string; pipeline_id: string } | null;
}

async function checkCard(db: SupabaseClient, accountId: string, contactId: string | null, dealId: string, title: string, reason: string): Promise<void> {
  await db.from('tasks').insert({ account_id: accountId, contact_id: contactId, deal_id: dealId, type: 'approval', source: 'assistant', priority: 2, title, reason, due_at: new Date().toISOString() });
}

/** Marry a tenant-side contact and an owner-side contact into one deal. */
export async function linkSides(db: SupabaseClient, accountId: string, buyerId: string, ownerId: string, why: string): Promise<boolean> {
  const cols = 'id, contact_id, counterparty_contact_id, pipeline_id, stage_id, status, value, unit_label, title';
  const [{ data: bd }, { data: od }, { data: names }] = await Promise.all([
    db.from('deals').select(cols).eq('account_id', accountId).eq('contact_id', buyerId).eq('status', 'open').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('deals').select(cols).eq('account_id', accountId).eq('contact_id', ownerId).eq('status', 'open').order('updated_at', { ascending: false }).limit(1).maybeSingle(),
    db.from('contacts').select('id, name, phone').in('id', [buyerId, ownerId]),
  ]);
  const name = (id: string) => { const c = (names ?? []).find((x) => x.id === id); return (c?.name as string) || (c?.phone as string) || 'client'; };
  const buyer = bd as DealRow | null;
  const owner = od as DealRow | null;
  if (buyer?.counterparty_contact_id === ownerId) return false; // already married
  const keep = buyer ?? owner;
  if (!keep) return false;
  const patch: Record<string, unknown> = { contact_id: buyerId, counterparty_contact_id: ownerId, updated_at: new Date().toISOString() };
  if (buyer && owner && owner.id !== buyer.id) {
    // Keep the furthest stage and a real figure; fold the owner's copy in.
    const [sb, so] = await Promise.all([stageIndex(db, buyer.stage_id), stageIndex(db, owner.stage_id)]);
    if (sb && so && so.pipeline_id === sb.pipeline_id && so.position > sb.position) patch.stage_id = owner.stage_id;
    if (!Number(buyer.value) && Number(owner.value)) patch.value = owner.value;
    if (!buyer.unit_label && owner.unit_label) patch.unit_label = owner.unit_label;
    await db.from('tasks').update({ status: 'cancelled', completed_at: new Date().toISOString() }).eq('account_id', accountId).eq('deal_id', owner.id).eq('status', 'open');
    await db.from('deals').delete().eq('id', owner.id);
  }
  await db.from('deals').update(patch).eq('id', keep.id);
  await checkCard(db, accountId, buyerId, keep.id, `Check deal: ${name(buyerId)} ↔ ${name(ownerId)} linked`,
    `Hermes put ${name(buyerId)} (tenant/buyer side) and ${name(ownerId)} (owner side) on one deal: ${why}. Right?`);
  return true;
}

/** His documents sent to two people, one on each side → marry them. */
export async function scanSharedDocs(db: SupabaseClient, accountId: string, now = new Date()): Promise<number> {
  const since = new Date(now.getTime() - 45 * 86400_000).toISOString();
  const { data } = await db.from('messages')
    .select('content_text, conversation:conversations!inner(account_id, contact:contacts!inner(id, contact_type))')
    .eq('conversation.account_id', accountId).eq('sender_type', 'agent').eq('content_type', 'document')
    .gte('created_at', since).limit(1000);
  const byDoc = new Map<string, Map<string, string | null>>();
  for (const m of (data ?? []) as unknown as { content_text: string | null; conversation: { contact: { id: string; contact_type: string | null } } }[]) {
    const d = normDoc(m.content_text);
    if (!isDealDoc(d)) continue;
    const people = byDoc.get(d) ?? new Map<string, string | null>();
    people.set(m.conversation.contact.id, m.conversation.contact.contact_type);
    byDoc.set(d, people);
  }
  let linked = 0;
  for (const [doc, people] of byDoc) {
    if (people.size < 2) continue;
    const buyers = [...people].filter(([, t]) => t && BUYER_SIDE.has(t)).map(([id]) => id);
    const owners = [...people].filter(([, t]) => t && OWNER_SIDE.has(t)).map(([id]) => id);
    if (buyers.length === 1 && owners.length === 1 && (await linkSides(db, accountId, buyers[0], owners[0], `you sent both of them "${doc}"`))) linked++;
  }
  return linked;
}

/** An owner's deal and a tenant's deal on the same unit → marry them. */
export async function linkByUnit(db: SupabaseClient, accountId: string, dealId: string): Promise<boolean> {
  const { data: d } = await db.from('deals').select('id, contact_id, pipeline_id, unit_label, counterparty_contact_id, contact:contacts!deals_contact_id_fkey(contact_type)').eq('id', dealId).maybeSingle();
  if (!d?.unit_label || d.counterparty_contact_id || !d.contact_id) return false;
  const myType = (d.contact as unknown as { contact_type: string | null } | null)?.contact_type ?? null;
  const { data: others } = await db.from('deals').select('id, contact_id, unit_label, contact:contacts!deals_contact_id_fkey(contact_type)')
    .eq('account_id', accountId).eq('pipeline_id', d.pipeline_id).eq('status', 'open').neq('id', dealId).not('unit_label', 'is', null).limit(200);
  for (const o of (others ?? []) as unknown as { id: string; contact_id: string; unit_label: string; contact: { contact_type: string | null } | null }[]) {
    if (!sameUnit(d.unit_label as string, o.unit_label)) continue;
    const t = o.contact?.contact_type ?? null;
    if (myType && OWNER_SIDE.has(myType) && t && BUYER_SIDE.has(t)) return linkSides(db, accountId, o.contact_id, d.contact_id as string, `same unit (${d.unit_label})`);
    if (myType && BUYER_SIDE.has(myType) && t && OWNER_SIDE.has(t)) return linkSides(db, accountId, d.contact_id as string, o.contact_id, `same unit (${d.unit_label})`);
  }
  return false;
}

/**
 * A deal on a unit is agreed: other people chasing that unit are still leads, so their deal
 * goes back to the first stage (unit cleared) and he gets a job to find them another unit.
 */
export async function closeRivals(db: SupabaseClient, accountId: string, dealId: string): Promise<number> {
  const { data: d } = await db.from('deals').select('id, pipeline_id, stage_id, unit_label, contact_id, counterparty_contact_id').eq('id', dealId).maybeSingle();
  if (!d?.unit_label) return 0;
  const st = await stageIndex(db, d.stage_id as string);
  if (!st || !CLOSED_STAGES.has(st.name)) return 0;
  const { data: first } = await db.from('pipeline_stages').select('id, name').eq('pipeline_id', d.pipeline_id).neq('name', 'Listing appointment').order('position', { ascending: true }).limit(1).maybeSingle();
  if (!first) return 0;
  const { data: others } = await db.from('deals').select('id, contact_id, unit_label, contact:contacts!deals_contact_id_fkey(name, phone, contact_type)')
    .eq('account_id', accountId).eq('pipeline_id', d.pipeline_id).eq('status', 'open').neq('id', dealId).not('unit_label', 'is', null).limit(200);
  let n = 0;
  for (const o of (others ?? []) as unknown as { id: string; contact_id: string; unit_label: string; contact: { name: string | null; phone: string | null; contact_type: string | null } | null }[]) {
    if (o.contact_id === d.counterparty_contact_id || !sameUnit(d.unit_label as string, o.unit_label)) continue;
    if (o.contact?.contact_type && OWNER_SIDE.has(o.contact.contact_type)) continue; // the owner's side is a link, not a rival
    const who = o.contact?.name || o.contact?.phone || 'client';
    await db.from('deals').update({ stage_id: first.id, unit_label: null, updated_at: new Date().toISOString() }).eq('id', o.id);
    await db.from('tasks').insert({
      account_id: accountId, contact_id: o.contact_id, deal_id: o.id, type: 'whatsapp', source: 'assistant', priority: 1,
      title: `Find ${who} another unit`, reason: `${o.unit_label} went to another tenant. Still a live lead: send them alternatives.`,
      due_at: new Date().toISOString(), plan_key: `rival|${o.id}|${dealId}`,
    });
    n++;
  }
  return n;
}
