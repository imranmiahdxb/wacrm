// ============================================================
// Listing desk: every unit an owner offers is pushed until it's live.
//
// A unit an owner offers gets a checklist — title deed, owner ID,
// Form A, photos, price, availability — ticked by itself from the
// chat (documents and photos the owner sends, the price and date they
// give) or by a tap. While something is missing there is ONE job for
// the unit, with a message to the owner asking for exactly what's
// missing. When everything is in, the job turns into "Ready to go
// live" at the top of the list; a day later still not live, it's hot.
// "It's live" closes it and sends it to the clients it suits.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { matchUnit } from './autopilot';

export const ITEMS = ['title_deed', 'owner_id', 'form_a', 'photos', 'price', 'availability'] as const;
export type Item = (typeof ITEMS)[number];
export type Checklist = Partial<Record<Item, 'auto' | 'manual'>>;

export const ITEM_LABEL: Record<Item, string> = {
  title_deed: 'title deed', owner_id: 'owner ID (Emirates ID or passport)', form_a: 'signed Form A',
  photos: 'photos', price: 'asking price', availability: 'availability date / keys',
};

const ASK: Record<Item, string> = {
  title_deed: 'a copy of the title deed', owner_id: 'a copy of your Emirates ID or passport', form_a: 'the signed Form A',
  photos: 'some photos (or a time I can go and take them)', price: 'the asking price', availability: 'when it\'s available and where the keys are',
};

export interface Evidence {
  docKinds: string[];       // doc_kind of documents/photos the owner sent since it was offered
  fileNames: string[];      // file names of documents they sent
  images: number;           // plain photos they sent (rooms, views)
  hasPrice: boolean;
  hasAvailability: boolean;
}

/** Pure: what the chat already proves, merged with his taps (taps are never undone). */
export function checklistFrom(e: Evidence, current: Checklist): Checklist {
  const out: Checklist = { ...current };
  const tick = (i: Item, ok: boolean) => {
    if (ok && !out[i]) out[i] = 'auto';
  };
  tick('title_deed', e.docKinds.includes('title_deed'));
  tick('owner_id', e.docKinds.includes('emirates_id') || e.docKinds.includes('passport'));
  tick('form_a', e.fileNames.some((f) => /form\s*[-_ ]?a\b/i.test(f)) || e.docKinds.includes('form'));
  tick('photos', e.images >= 3);
  tick('price', e.hasPrice);
  tick('availability', e.hasAvailability);
  return out;
}

export function missingOf(c: Checklist): Item[] {
  return ITEMS.filter((i) => !c[i]);
}

/** Pure: the message to the owner asking for what's missing. */
export function askOwnerDraft(firstName: string | null, unit: string, missing: Item[]): string {
  const asks = missing.map((m) => ASK[m]);
  const list = asks.length > 1 ? `${asks.slice(0, -1).join(', ')} and ${asks[asks.length - 1]}` : asks[0];
  return `Hi${firstName ? ` ${firstName}` : ''}, to get ${unit} live I just need ${list}. Then I'll push it out to my tenants straight away 👍`;
}

function first(name: string | null): string | null {
  const f = (name ?? '').trim().split(/\s+/)[0];
  return f && !/\d/.test(f) ? f : null;
}

/** Re-check one unit and keep its single job in step. */
export async function refreshListing(db: SupabaseClient, accountId: string, unitId: string, now = new Date()): Promise<void> {
  const { data: u } = await db.from('units')
    .select('id, building, unit_no, listing_stage, listing_checklist, offered_at, owner_contact_id, asking_rent, asking_price, notes, owner:contacts!units_owner_contact_id_fkey(name, phone)')
    .eq('account_id', accountId).eq('id', unitId).maybeSingle();
  if (!u || !u.owner_contact_id || !['offered', 'collecting', 'ready'].includes(u.listing_stage as string)) return;
  const unit = `${u.building} ${u.unit_no}`;
  const since = (u.offered_at as string | null) ?? new Date(now.getTime() - 30 * 86400_000).toISOString();
  const { data: conv } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', u.owner_contact_id).limit(1).maybeSingle();
  const { data: media } = conv
    ? await db.from('messages').select('content_type, doc_kind, content_text').eq('conversation_id', conv.id).eq('sender_type', 'customer')
        .in('content_type', ['image', 'document']).gte('created_at', new Date(Date.parse(since) - 2 * 86400_000).toISOString()).limit(200)
    : { data: [] };
  const rows = (media ?? []) as { content_type: string; doc_kind: string | null; content_text: string | null }[];
  const checklist = checklistFrom({
    docKinds: rows.map((r) => r.doc_kind ?? '').filter(Boolean),
    fileNames: rows.filter((r) => r.content_type === 'document').map((r) => r.content_text ?? ''),
    images: rows.filter((r) => r.content_type === 'image' && (!r.doc_kind || r.doc_kind === 'photo')).length,
    hasPrice: Boolean(u.asking_rent || u.asking_price),
    hasAvailability: /available/i.test((u.notes as string | null) ?? ''),
  }, (u.listing_checklist as Checklist | null) ?? {});
  const missing = missingOf(checklist);
  const stage = missing.length ? 'collecting' : 'ready';
  await db.from('units').update({ listing_checklist: checklist, listing_stage: stage }).eq('id', unitId);

  const owner = u.owner as unknown as { name: string | null; phone: string | null } | null;
  const key = `listing|${unitId}`;
  const waitedDays = (now.getTime() - Date.parse(since)) / 86400_000;
  const job = stage === 'ready'
    ? {
        title: `${waitedDays > 1 ? '🔥 ' : ''}Ready to go live: ${unit}`,
        reason: `Everything's in from ${owner?.name || 'the owner'}. List it on Bayut / Property Finder, then tap "It's live" to send it to matching clients.`,
        draft_message: null, priority: 1, type: 'paperwork',
      }
    : {
        title: `Get ${unit} live: need ${missing.length} thing${missing.length > 1 ? 's' : ''}`,
        reason: `Still missing: ${missing.map((m) => ITEM_LABEL[m]).join(', ')}.`,
        draft_message: askOwnerDraft(first(owner?.name ?? null), unit, missing), priority: 2, type: 'whatsapp',
      };
  const { data: last } = await db.from('tasks').select('id, title, status, completed_at').eq('account_id', accountId).eq('plan_key', key)
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  const open = last?.status === 'open' ? last : null;
  if (last && last.status === 'done') {
    // He swiped "Ready to go live" done: he listed it.
    if (stage === 'ready' && last.title.includes('Ready to go live')) {
      await updateListing(db, accountId, unitId, { live: true }, now);
      return;
    }
    // He swiped "need X" done (asked the owner): give them two days before asking again.
    if (last.completed_at && now.getTime() - Date.parse(last.completed_at) < 2 * 86400_000) return;
  }
  if (open) {
    if (open.title !== job.title) await db.from('tasks').update({ ...job, due_at: now.toISOString() }).eq('id', open.id);
  } else {
    await db.from('tasks').insert({ account_id: accountId, contact_id: u.owner_contact_id, unit_id: unitId, source: 'assistant', plan_key: key, due_at: now.toISOString(), ...job });
  }
}

/** An owner offered a unit: start the desk for it. */
export async function startListing(db: SupabaseClient, accountId: string, unitId: string, ownerContactId: string, now = new Date()): Promise<void> {
  await db.from('units').update({ listing_stage: 'offered', offered_at: now.toISOString(), owner_contact_id: ownerContactId }).eq('id', unitId).is('listing_stage', null);
  await refreshListing(db, accountId, unitId, now);
}

/** Every tick: units still being collected or waiting to go live. */
export async function refreshOpenListings(db: SupabaseClient, accountId: string, now = new Date()): Promise<void> {
  const { data } = await db.from('units').select('id').eq('account_id', accountId).in('listing_stage', ['offered', 'collecting', 'ready']).limit(50);
  for (const u of data ?? []) await refreshListing(db, accountId, u.id as string, now).catch((e) => console.error('[listing] refresh failed:', e));
}

/** He ticked an item, or said it's live. */
export async function updateListing(
  db: SupabaseClient, accountId: string, unitId: string, a: { tick?: Item; live?: boolean }, now = new Date(),
): Promise<{ ok: boolean; matched?: number }> {
  const { data: u } = await db.from('units').select('id, listing_checklist, owner_contact_id').eq('account_id', accountId).eq('id', unitId).maybeSingle();
  if (!u) return { ok: false };
  if (a.tick) {
    const c = { ...((u.listing_checklist as Checklist | null) ?? {}), [a.tick]: 'manual' as const };
    await db.from('units').update({ listing_checklist: c }).eq('id', unitId);
    await refreshListing(db, accountId, unitId, now);
    return { ok: true };
  }
  if (a.live) {
    await db.from('units').update({ listing_stage: 'live', live_at: now.toISOString(), status: 'listed' }).eq('id', unitId);
    await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('account_id', accountId).eq('plan_key', `listing|${unitId}`).eq('status', 'open');
    const matched = await matchUnit(db, accountId, unitId, (u.owner_contact_id as string | null) ?? null);
    return { ok: true, matched };
  }
  return { ok: false };
}
