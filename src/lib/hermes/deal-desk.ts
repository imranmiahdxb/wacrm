// ============================================================
// Deal desk: what the chat reader (lead-intel) finds, filed where it
// belongs, as messages come in.
//   • deals  → "Leasing" or "Sales" pipeline, one open deal per person
//              and kind, moved forward as the chat moves (never back,
//              except to Lost);
//   • units  → shared by owners or agents ("Burj Crown 2304, 1BR, 120k"),
//              into Units with asking rent/price and who shared it;
//   • wants  → what a client is looking for, into Requirements, so it
//              can be matched to units.
// Pure helpers first (tested), then the writes.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { matchClient, matchUnit } from './autopilot';
import { startListing } from './listing-desk';
import { closeRivals, linkByUnit } from './deal-link';

export type DealKind = 'rent' | 'sale';
export type DealStage = 'listing' | 'enquiry' | 'viewing' | 'offer' | 'agreed' | 'paperwork' | 'won' | 'lost';

export const PIPELINES: Record<DealKind, { name: string; stages: string[]; colors: string[] }> = {
  rent: {
    name: 'Leasing',
    stages: ['New enquiry', 'Viewing', 'Offer', 'Agreed', 'Contract & Ejari', 'Moved in', 'Lost'],
    colors: ['#64748b', '#3b82f6', '#f59e0b', '#8b5cf6', '#06b6d4', '#22c55e', '#ef4444'],
  },
  sale: {
    name: 'Sales',
    stages: ['Enquiry', 'Viewing', 'Offer', 'MOU / Form F', 'Transfer', 'Completed', 'Lost'],
    colors: ['#64748b', '#3b82f6', '#f59e0b', '#8b5cf6', '#06b6d4', '#22c55e', '#ef4444'],
  },
};

/** Owners who want to list: the column before New enquiry. Converts into a deal when a tenant/buyer comes. */
export const INTAKE_STAGE = 'Listing appointment';
const INTAKE_COLOR = '#ec4899';

const STAGE_INDEX: Record<Exclude<DealStage, 'listing'>, number> = { enquiry: 0, viewing: 1, offer: 2, agreed: 3, paperwork: 4, won: 5, lost: 6 };

export interface DealSignal {
  kind: DealKind;
  side: 'landlord' | 'tenant' | 'buyer' | 'seller' | null;
  unit: string | null;
  stage: DealStage;
  value_aed: number | null;
  /** The reader's certainty about the stage (0-1). Under ASK_BELOW, Imran is asked to check. */
  confidence: number;
  /** The bit of the chat it read this from, shown when he's asked to check. */
  why?: string | null;
}

/** Below this, a filed or moved deal gets a "Check deal" card; above it, Hermes just files it. */
export const ASK_BELOW = 0.8;

export interface ListingSignal {
  building: string;
  unit_no: string;
  beds: number | null;
  size_sqft: number | null;
  rent_aed: number | null;
  price_aed: number | null;
  furnished: boolean | null;
  cheques: number | null;
  available_from: string | null;
  status: 'available' | 'let' | 'sold';
}

/** Pure: "130k", "AED 120,000", "1.4M", "1.2 million" → number of AED. */
export function parseAed(text: string | null | undefined): number | null {
  if (!text) return null;
  const m = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k|m|mn|million|thousand)?\b/i);
  if (!m) return null;
  let n = Number(m[1]);
  const unit = (m[2] ?? '').toLowerCase();
  if (unit === 'k' || unit === 'thousand') n *= 1_000;
  else if (unit === 'm' || unit === 'mn' || unit === 'million') n *= 1_000_000;
  return n >= 1_000 ? Math.round(n) : null;
}

/** Pure: "studio" → [0,0], "2BR" → [2,2], "2-3 bed" → [2,3]. */
export function parseBeds(text: string | null | undefined): [number, number] | null {
  if (!text) return null;
  if (/studio/i.test(text)) return [0, 0];
  const m = text.match(/(\d+(?:\.5)?)\s*(?:-|–|to)\s*(\d+(?:\.5)?)/) ?? text.match(/(\d+(?:\.5)?)/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2] ?? m[1]);
  return a <= 10 && b <= 10 ? [Math.min(a, b), Math.max(a, b)] : null;
}

/** Pure: where an open deal should go next. Never backwards, except to lost; won/lost close it. */
export function nextStage(current: number | null, signal: DealStage): { index: number; status: 'open' | 'won' | 'lost' } | null {
  if (signal === 'listing') return null; // filed in the intake column, never moves a deal
  const target = STAGE_INDEX[signal];
  if (signal === 'lost') return { index: STAGE_INDEX.lost, status: 'lost' };
  if (current !== null && target <= current) return null;
  return { index: target, status: signal === 'won' ? 'won' : 'open' };
}

export function parseDeal(raw: unknown): DealSignal | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const kind = d.kind === 'rent' || d.kind === 'sale' ? d.kind : null;
  const stage = typeof d.stage === 'string' && (d.stage in STAGE_INDEX || d.stage === 'listing') ? (d.stage as DealStage) : null;
  if (!kind || !stage) return null;
  const side = ['landlord', 'tenant', 'buyer', 'seller'].includes(d.side as string) ? (d.side as DealSignal['side']) : null;
  const value = typeof d.value_aed === 'number' && d.value_aed > 1000 ? Math.round(d.value_aed) : null;
  const confidence = typeof d.confidence === 'number' && d.confidence >= 0 && d.confidence <= 1 ? d.confidence : 0.5;
  const why = typeof d.why === 'string' && d.why.trim() ? d.why.trim().slice(0, 240) : null;
  return { kind, side, unit: typeof d.unit === 'string' && d.unit.trim() ? d.unit.trim().slice(0, 120) : null, stage, value_aed: value, confidence, why };
}

export function parseListings(raw: unknown): ListingSignal[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  const out: ListingSignal[] = [];
  for (const x of raw.slice(0, 15)) {
    if (!x || typeof x !== 'object') continue;
    const l = x as Record<string, unknown>;
    const building = typeof l.building === 'string' ? l.building.trim().slice(0, 80) : '';
    const unit = typeof l.unit_no === 'string' || typeof l.unit_no === 'number' ? String(l.unit_no).trim().slice(0, 20) : '';
    if (!building || !unit) continue; // only real, specific units
    out.push({
      building,
      unit_no: unit,
      beds: num(l.beds) ?? (l.beds === 0 ? 0 : null),
      size_sqft: num(l.size_sqft),
      rent_aed: num(l.rent_aed),
      price_aed: num(l.price_aed),
      furnished: typeof l.furnished === 'boolean' ? l.furnished : null,
      cheques: num(l.cheques),
      available_from: typeof l.available_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(l.available_from) ? l.available_from : null,
      status: l.status === 'let' || l.status === 'sold' ? l.status : 'available',
    });
  }
  return out;
}

// ------------------------------------------------------------
// Writes
// ------------------------------------------------------------

export async function ownerOf(db: SupabaseClient, accountId: string): Promise<{ owner: string; currency: string } | null> {
  const { data } = await db.from('accounts').select('owner_user_id, default_currency').eq('id', accountId).maybeSingle();
  return data?.owner_user_id ? { owner: data.owner_user_id as string, currency: (data.default_currency as string | null) ?? 'AED' } : null;
}

/** The Leasing or Sales pipeline, created with its stages the first time. */
export async function ensurePipeline(db: SupabaseClient, accountId: string, ownerId: string, kind: DealKind): Promise<{ id: string; stages: string[]; intake: string | null } | null> {
  const spec = PIPELINES[kind];
  const { data: found } = await db.from('pipelines').select('id').eq('account_id', accountId).eq('name', spec.name).limit(1).maybeSingle();
  let id = found?.id as string | undefined;
  if (!id) {
    const { data: made } = await db.from('pipelines').insert({ account_id: accountId, user_id: ownerId, name: spec.name, ...(kind === 'rent' ? { commission_pct: 5, commission_min: 5000 } : {}) }).select('id').single();
    id = made?.id as string | undefined;
    if (!id) return null;
    await db.from('pipeline_stages').insert([{ pipeline_id: id, name: INTAKE_STAGE, position: 0, color: INTAKE_COLOR }, ...spec.stages.map((name, i) => ({ pipeline_id: id, name, position: i + 1, color: spec.colors[i] }))]);
  }
  const { data: stages } = await db.from('pipeline_stages').select('id, name, position').eq('pipeline_id', id).order('position');
  const byName = new Map((stages ?? []).map((s) => [s.name as string, s.id as string]));
  const ids = spec.stages.map((n) => byName.get(n)).filter((x): x is string => Boolean(x));
  return ids.length === spec.stages.length ? { id, stages: ids, intake: byName.get(INTAKE_STAGE) ?? null } : null;
}

export async function fileDeal(db: SupabaseClient, accountId: string, contactId: string, conversationId: string, who: string, deal: DealSignal): Promise<void> {
  // He said this chat isn't a deal: never file one again.
  const { data: c } = await db.from('contacts').select('not_a_deal').eq('account_id', accountId).eq('id', contactId).maybeSingle();
  if (c?.not_a_deal) return;
  // The landlord / seller of the unit: mark them as the owner side (unless he typed them himself),
  // so their deal marries the tenant's and is never treated as a rival tenant.
  const ownerSide = deal.side === 'landlord' || deal.side === 'seller';
  if (ownerSide) await db.from('contacts').update({ contact_type: 'owner' }).eq('account_id', accountId).eq('id', contactId).is('contact_type', null);
  const acct = await ownerOf(db, accountId);
  if (!acct) return;
  const pipe = await ensurePipeline(db, accountId, acct.owner, deal.kind);
  if (!pipe) return;
  // An open deal for this person in either pipeline (he may have moved it to the other one).
  // (Or the deal he's the other side of: an owner's chat moves the deal he's married to.)
  const { data: anyOpen } = await db.from('deals').select('id, stage_id, value, pipeline_id, contact_id')
    .eq('account_id', accountId).or(`contact_id.eq.${contactId},counterparty_contact_id.eq.${contactId}`).eq('status', 'open')
    .order('created_at', { ascending: false }).limit(5);
  const open = (anyOpen ?? []).find((d) => d.pipeline_id === pipe.id) ?? null;
  // He put this person's deal in the other pipeline himself: that's his call, don't open a second one.
  if (!open && (anyOpen ?? []).length) return;
  // An owner who wants to list (listing appointment, valuation): the intake column.
  if (deal.stage === 'listing') {
    if (open || !pipe.intake) return; // already on a deal (or married to a tenant's): nothing to add
    const t = `List${deal.unit ? ` · ${deal.unit}` : ''} · ${who}`;
    const { data: made } = await db.from('deals').insert({
      account_id: accountId, user_id: acct.owner, pipeline_id: pipe.id, stage_id: pipe.intake,
      contact_id: contactId, conversation_id: conversationId, title: t, value: deal.value_aed ?? 0,
      currency: acct.currency, status: 'open', notes: 'Opened by Hermes from the WhatsApp chat.', unit_label: deal.unit ?? null,
    }).select('id').single();
    if (made) await afterDealChange(db, accountId, made.id as string);
    return;
  }
  const current = open ? pipe.stages.indexOf(open.stage_id as string) : null;
  let next = nextStage(current, deal.stage);
  // Offer rejected / unit gone but still looking: back to the first stage, and find them another unit.
  let backToStart = false;
  if (!next && open && !ownerSide && deal.stage === 'enquiry' && deal.confidence >= 0.9 && current !== null && current >= 2 && current <= 3) {
    next = { index: 0, status: 'open' };
    backToStart = true;
  }
  const title = `${deal.kind === 'rent' ? 'Rent' : 'Sale'}${deal.unit ? ` · ${deal.unit}` : ''} · ${who}`;
  const stageName = (i: number) => PIPELINES[deal.kind].stages[i];
  if (open) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (next) {
      patch.stage_id = pipe.stages[next.index];
      patch.status = next.status;
      if (deal.confidence < ASK_BELOW) patch.hermes_check = 'pending';
      if (deal.why) patch.hermes_why = deal.why;
    }
    if (deal.value_aed && (!Number(open.value) || (next && ['offer', 'agreed', 'paperwork'].includes(deal.stage)))) patch.value = deal.value_aed;
    if (deal.unit) {
      patch.unit_label = deal.unit;
      if (open.contact_id === contactId) patch.title = title; // the owner's chat doesn't rename the tenant's deal
    }
    if (Object.keys(patch).length > 1) await db.from('deals').update(patch).eq('id', open.id);
    if (backToStart) {
      await db.from('deals').update({ unit_label: null }).eq('id', open.id);
      await db.from('tasks').insert({
        account_id: accountId, contact_id: contactId, deal_id: open.id, type: 'whatsapp', source: 'assistant', priority: 1,
        title: `Find ${who} another unit`, reason: 'Their offer fell through but they are still looking: send alternatives.',
        due_at: new Date().toISOString(), plan_key: `rival|${open.id}|rejected`,
      });
    }
    await afterDealChange(db, accountId, open.id as string);
    if (next && deal.confidence < ASK_BELOW) await askToCheck(db, accountId, contactId, open.id as string, who, PIPELINES[deal.kind].name, stageName(next.index), true);
    return;
  }
  if (!next || next.status === 'lost') return; // nothing to open
  const { data: made } = await db.from('deals').insert({
    account_id: accountId, user_id: acct.owner, pipeline_id: pipe.id, stage_id: pipe.stages[next.index],
    contact_id: contactId, conversation_id: conversationId, title, value: deal.value_aed ?? 0,
    currency: acct.currency, status: next.status, notes: 'Opened by Hermes from the WhatsApp chat.', hermes_check: deal.confidence < ASK_BELOW ? 'pending' : null, hermes_why: deal.why ?? null,
    unit_label: deal.unit ?? null,
  }).select('id').single();
  if (made) await afterDealChange(db, accountId, made.id as string);
  if (made && deal.confidence < ASK_BELOW) await askToCheck(db, accountId, contactId, made.id as string, who, PIPELINES[deal.kind].name, stageName(next.index), false);
}

/** Marry it with the other side's deal on the same unit; once agreed, other tenants on the unit go back to finding another unit. */
export async function afterDealChange(db: SupabaseClient, accountId: string, dealId: string): Promise<void> {
  await linkByUnit(db, accountId, dealId).catch((e) => console.error('[deal-desk] link:', e));
  await closeRivals(db, accountId, dealId).catch((e) => console.error('[deal-desk] rivals:', e));
}

/** One "Is this right?" card per deal in Needs you; a newer move updates it. Never on Google Calendar. */
export async function askToCheck(
  db: SupabaseClient, accountId: string, contactId: string, dealId: string, who: string, pipeline: string, stage: string, moved: boolean,
): Promise<void> {
  const card = {
    title: `Check deal: ${who} → ${pipeline} · ${stage}`,
    reason: moved ? `Hermes moved this deal to ${stage} from the chat. Is that right?` : `Hermes filed this from the chat as ${pipeline} · ${stage}. Is that right?`,
    due_at: new Date().toISOString(),
    priority: 2,
  };
  const { data: open } = await db.from('tasks').select('id').eq('account_id', accountId).eq('deal_id', dealId).eq('status', 'open').limit(1).maybeSingle();
  if (open) await db.from('tasks').update(card).eq('id', open.id);
  else await db.from('tasks').insert({ account_id: accountId, contact_id: contactId, deal_id: dealId, type: 'approval', source: 'assistant', ...card });
}

export async function fileListings(db: SupabaseClient, accountId: string, contactId: string, contactType: string | null, who: string, listings: ListingSignal[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  for (const l of listings) {
    const { data: existing } = await db.from('units').select('id, notes').eq('account_id', accountId)
      .ilike('building', l.building).eq('unit_no', l.unit_no).limit(1).maybeSingle();
    const facts: Record<string, unknown> = {
      status: l.status === 'let' ? 'let' : l.status === 'sold' ? 'sold' : 'listed',
      ...(l.beds !== null ? { beds: l.beds } : {}),
      ...(l.size_sqft ? { size_sqft: Math.round(l.size_sqft) } : {}),
      ...(l.rent_aed ? { asking_rent: l.rent_aed } : {}),
      ...(l.price_aed ? { asking_price: l.price_aed } : {}),
      ...(l.furnished !== null ? { furnished: l.furnished } : {}),
      ...(l.cheques ? { cheques_accepted: Math.round(l.cheques) } : {}),
      updated_at: new Date().toISOString(),
    };
    const note = `${today}: shared by ${who}${l.available_from ? `, available ${l.available_from}` : ''}`;
    let unitId = existing?.id as string | undefined;
    if (existing) {
      const notes = existing.notes && (existing.notes as string).includes(note) ? existing.notes : [existing.notes, note].filter(Boolean).join('\n').slice(-2000);
      await db.from('units').update({ ...facts, notes }).eq('id', existing.id);
    } else {
      const { data: made } = await db.from('units').insert({ account_id: accountId, building: l.building, unit_no: l.unit_no, ...facts, notes: note, source_contact_id: contactId }).select('id').single();
      unitId = made?.id as string | undefined;
      if (unitId && contactType === 'owner' && l.status === 'available') {
        // The listing desk pushes it until it's live; the owner gets an update a week on.
        await startListing(db, accountId, unitId, contactId).catch((e) => console.error('[deal-desk] listing desk:', e));
        await followUpNewListing(db, accountId, contactId, who, l);
      }
    }
    if (unitId && contactType === 'owner') {
      await db.from('contact_units').upsert({ account_id: accountId, contact_id: contactId, unit_id: unitId, role: 'owner' }, { onConflict: 'contact_id,unit_id,role', ignoreDuplicates: true });
    }
    // Who is it for? Clients whose search it suits get a "send this" job.
    if (unitId && l.status === 'available') await matchUnit(db, accountId, unitId, contactId).catch((e) => console.error('[deal-desk] match unit:', e));
  }
}

/** An owner offered a unit: a check-in with them a week later, unless one is already booked. */
async function followUpNewListing(db: SupabaseClient, accountId: string, contactId: string, who: string, l: ListingSignal): Promise<void> {
  const unit = `${l.building} ${l.unit_no}`;
  const now = Date.now();
  const { data: booked } = await db.from('tasks').select('id').eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'open').eq('type', 'callback').limit(1).maybeSingle();
  if (!booked) {
    await db.from('tasks').insert({
      account_id: accountId, contact_id: contactId, type: 'callback', source: 'assistant', priority: 2,
      title: `Update ${who} on ${unit}`, reason: 'A week since they offered it: share enquiries, viewings and feedback, and check the price.',
      due_at: new Date(now + 7 * 86400_000).toISOString(),
    });
  }
}

export interface Wants {
  purpose: 'rent' | 'buy' | null;
  areas: string[];
  buildings: string[];
  bedrooms: string | null;
  budget: string | null;
  move_in: string | null;
  other: string | null;
}

export async function fileRequirement(db: SupabaseClient, accountId: string, contactId: string, w: Wants): Promise<void> {
  if (!w.purpose) return;
  if (!w.areas.length && !w.buildings.length && !w.bedrooms && !w.budget) return;
  const beds = parseBeds(w.bedrooms);
  const row = {
    kind: w.purpose,
    buildings: w.buildings,
    communities: w.areas,
    beds_min: beds?.[0] ?? null,
    beds_max: beds?.[1] ?? null,
    budget_max: parseAed(w.budget),
    move_by: w.move_in && /^\d{4}-\d{2}-\d{2}$/.test(w.move_in) ? w.move_in : null,
    notes: w.other,
  };
  const { data: open } = await db.from('requirements').select('id').eq('account_id', accountId).eq('contact_id', contactId)
    .eq('kind', w.purpose).eq('status', 'active').limit(1).maybeSingle();
  if (open) await db.from('requirements').update(row).eq('id', open.id);
  else await db.from('requirements').insert({ account_id: accountId, contact_id: contactId, status: 'active', ...row });
  // Units already on the books that suit them.
  await matchClient(db, accountId, contactId).catch((e) => console.error('[deal-desk] match client:', e));
}
