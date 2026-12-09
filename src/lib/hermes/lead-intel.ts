// ============================================================
// Lead intelligence: reads a chat and pulls out what a broker would
// note down.
//   • portal leads: Bayut / Property Finder / Dubizzle links, and which
//     listing they came in on;
//   • what they want: rent or buy, areas, buildings, bedrooms, budget,
//     move-in date, cheques, furnishing (also when they ask about other
//     properties);
//   • viewings: proposed, confirmed, moved or cancelled, with the date
//     and time in Imran's time zone.
// Confirmed and proposed viewings become "viewing" to-dos (so they're
// on the Calendar and in Google), each with a "how did it go?" follow-up
// two hours later. A moved viewing moves its to-do; a cancelled one is
// cancelled.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { transcript, type TranscriptRow } from './client-summary';
import { localToUtcIso } from './tasks';
import { agentSignature, knowHowSection } from './know-how';
import { parsePromises, syncPromises, type Promise_ } from './promises';
import { alertHot, hotReason } from './hot-alert';
import { loadCorrections } from './deal-review';
import { syncMoveIn } from './move-in';
import { fileDeal, fileListings, fileRequirement, parseDeal, parseListings, type DealSignal, type ListingSignal } from './deal-desk';

export const LEAD_MESSAGES = 80;

// ------------------------------------------------------------
// Portal links
// ------------------------------------------------------------

export interface PortalLink {
  portal: 'bayut' | 'propertyfinder' | 'dubizzle';
  url: string;
  ref: string | null;
}

const PORTALS: { portal: PortalLink['portal']; host: RegExp; ref: RegExp }[] = [
  { portal: 'bayut', host: /(^|\.)bayut\.com$/i, ref: /details-(\d+)/i },
  { portal: 'propertyfinder', host: /(^|\.)propertyfinder\.ae$/i, ref: /-(\d{5,})\.html|\/(\d{5,})(?:[/?#]|$)/i },
  { portal: 'dubizzle', host: /(^|\.)dubizzle\.com$/i, ref: /-(\d{5,})(?:[/?#.]|$)|\/(\d{5,})(?:[/?#]|$)/i },
];

export function extractPortalLinks(text: string): PortalLink[] {
  const out: PortalLink[] = [];
  for (const raw of text.match(/https?:\/\/[^\s<>"')]+/gi) ?? []) {
    let u: URL;
    try { u = new URL(raw.replace(/[.,;!?]+$/, '')); } catch { continue; }
    const p = PORTALS.find((x) => x.host.test(u.hostname));
    if (!p) continue;
    const m = u.pathname.match(p.ref);
    const url = `${u.origin}${u.pathname}`;
    if (!out.some((o) => o.url === url)) out.push({ portal: p.portal, url, ref: m ? (m[1] ?? m[2] ?? null) : null });
  }
  return out;
}

/** Cheap gate before spending AI on a message. */
export function mightMatter(text: string): boolean {
  return /\b\d{3,4}\b|unit|apartment|villa|listing|offer|deposit|ejari|contract|mou|form f|transfer|keys|handover|cheque|aed|\bk\b|bayut|propertyfinder|property finder|dubizzle|view|viewing|visit|see (it|the|unit|apartment|flat|villa)|show you|available|tomorrow|today|tonight|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\b\d{1,2}(:|\.)\d{2}\b|\b\d{1,2} ?(am|pm)\b|budget|move|cheque|bed|br\b|studio|furnished|rent|buy|price|aed|\bk\b|\d{2,3}k/i.test(text);
}

// ------------------------------------------------------------
// What the model returns
// ------------------------------------------------------------

export interface Viewing {
  date: string; // YYYY-MM-DD
  time: string | null; // HH:mm, his time zone
  place: string;
  status: 'proposed' | 'confirmed' | 'cancelled' | 'done';
}

export interface LeadInfo {
  purpose: 'rent' | 'buy' | null;
  enquired_about: string | null;
  areas: string[];
  buildings: string[];
  bedrooms: string | null;
  budget: string | null;
  move_in: string | null;
  cheques: string | null;
  furnishing: string | null;
  other: string | null;
  wants_other_options: boolean;
  viewings: Viewing[];
  portal_links: PortalLink[];
  /** The deal this chat is about, and how far it has got. */
  deal: DealSignal | null;
  /** Specific units shared in the chat (by owners or agents). */
  listings: ListingSignal[];
  /** Why he should reply now, when they're ready to act and waiting on him. */
  hot: string | null;
  /** He asked this person (an agent) for a unit he doesn't have: chase them, it's not a client deal. */
  sourcing: { wanted: string; for_client: string | null; his_words?: string | null } | null;
  /** What he told them he'd do and hasn't done yet in the chat. */
  promises: Promise_[];
}

export function buildLeadPrompt(operatorName: string, todayLine: string, corrections: string[] = []): string {
  return `You read WhatsApp chats for ${operatorName}, a Dubai real estate broker, and note what matters about the lead. Now is ${todayLine} (Dubai time).
Leads often start with a Bayut, Property Finder or Dubizzle link to a listing. Viewings, prices, move-in dates and searches for other properties come up later in the chat.

Return ONLY JSON, no markdown:
{"purpose":"rent"|"buy"|null,
 "enquired_about":"the listing or unit they first asked about, e.g. 'Burj Crown 2304, 1BR, 120k'" or null,
 "areas":[...], "buildings":[...],
 "bedrooms":"e.g. 1BR, 2-3BR, studio" or null,
 "budget":"in their words with the number, e.g. 'up to AED 130k/yr'" or null,
 "move_in":"date as YYYY-MM-DD if you can tell, else their words" or null,
 "cheques":"e.g. 4 cheques" or null,
 "furnishing":"furnished"|"unfurnished"|"either"|null,
 "other":"anything else they need (pets, parking, view, floor)" or null,
 "wants_other_options":true if they asked about or are open to other properties than the one they enquired about,
 "viewings":[{"date":"YYYY-MM-DD","time":"HH:mm" or null,"place":"building and unit, or what is being viewed","status":"proposed"|"confirmed"|"cancelled"|"done"}],
 "deal":{"kind":"rent"|"sale","side":"landlord"|"tenant"|"buyer"|"seller","unit":"building and unit" or null,"stage":"listing"|"enquiry"|"viewing"|"offer"|"agreed"|"paperwork"|"won"|"lost","value_aed":number or null,"confidence":0-1 how sure you are of the stage,"why":"the words in the chat that show this stage and figure, quoted short, with who said them, e.g. 'Owner: 70k on 2 cheques is fine'"} or null,
 "hot":"one short line, max 12 words, on why ${operatorName} should reply right now" or null,
 "sourcing":{"wanted":"the unit or kind of unit ${operatorName} asked them for, e.g. 'Costa Brava single row villa'","for_client":"the client it is for, if named" or null,"his_words":"${operatorName}'s own message asking for it, copied exactly"} or null,
 "promises":[{"what":"what ${operatorName} said he'd do for them, short, e.g. 'send 2 bed options in La Mer'","due":"YYYY-MM-DD HH:mm, or YYYY-MM-DD, if he gave a time or day, else null","his_words":"his message saying it, copied exactly"}],
 "listings":[{"building":"...","unit_no":"...","beds":number or null (0 = studio),"size_sqft":number or null,"rent_aed":yearly number or null,"price_aed":number or null,"furnished":true|false|null,"cheques":number or null,"available_from":"YYYY-MM-DD" or null,"status":"available"|"let"|"sold"}]}

Viewings: "place" is the building and unit number (e.g. "Burj Crown 2304"); if the unit isn't named in the chat, use the building or the listing they enquired about. Never write "this unit" or "the place".
List every viewing discussed, latest state only, one entry per viewing (if a viewing was moved, give only the new date). "confirmed" ONLY when the chat shows both sides agreed the same day AND time (one suggests "Saturday 5pm", the other says yes / ok / see you then; or they confirm "see you at 5 tomorrow"). Everything else is "proposed": asking to view, "maybe this weekend", a time offered with no reply, "let me check and come back", or a day with no time. When unsure, use "proposed". Keywords from ${operatorName} settle it: when HE writes "viewing confirmed" (any case, any order of the details), that viewing is "confirmed" for the day and time in that message (or the day and time just discussed); "viewing cancelled" makes it "cancelled"; "viewing moved" or "viewing rescheduled" means only the new day and time count. Work out real dates from words like "tomorrow" or "Saturday" using the message's date. Times are Dubai time, 24h.
Hot: only when THEIR latest messages show they are ready to act now and are waiting on ${operatorName}: they want to view today or tomorrow or confirm a viewing time, make or ask about an offer, say they'll take it or are ready to sign, ask for the contract, Ejari, deposit, payment or cheque details, have a firm budget and a move-in within about two weeks and ask what's available, an owner is ready to list or hand over keys, or they say they're about to go with another agent. null for thanks/ok, browsing, friends or colleagues chatting, or anything ${operatorName} has already answered.
Deal: only when this chat is a real piece of business ${operatorName} is working on (renting out or renting, buying or selling a property). Stage: "enquiry" = asked about it; "viewing" = viewing booked or done; "offer" = an offer or price being negotiated; "agreed" = terms agreed; "paperwork" = contract, Ejari, deposit, MOU/Form F, cheques being collected; "won" = moved in, keys handed over, or transfer done; "lost" = they went elsewhere, it's no longer available, or they're not interested. value_aed = the yearly rent or the price agreed or asked. null when the chat isn't a deal (e.g. friends, admin, a colleague chatting).
Offer vs budget: "offer" ONLY when a specific figure is put forward for a specific unit to be accepted or negotiated ("tenant offers 250k for 1601", "can the owner do 240k?"). A budget or price range for a search is NOT an offer, it is "enquiry" (or "viewing" if viewings are booked): "my budget is 85k", "looking for something around 80-90k", "find me a 1BR up to 85k". If the other side accepted the offer ("owner accepted 260k", "deal at 260", "ok we go ahead"), the stage is "agreed", not "offer". value_aed for an enquiry is their budget.
Listing: "listing" is for an owner/landlord/seller (side "landlord"/"seller") who wants to list their unit with ${operatorName} or has a listing appointment, valuation or visit to see their unit, with no tenant or buyer offer yet. A visit to the owner's unit to list it is not a tenant viewing. Once a tenant/buyer is offering on it, use the stage of that deal.
Stages after an offer: "agreed" = the owner/landlord accepted price and terms (cheques, start date). "paperwork" ONLY when the contract, Ejari, MOU or Form F is actually being drafted, sent or signed, or cheques/deposit are being collected. "lost" ONLY when they stopped (not looking any more, went with another agent, renewed where they are). If their offer was rejected or the unit went to someone else but they are still looking, the stage is "enquiry" again: they are still a lead and need another unit. A rejected offer followed by a higher one is still "offer" at the new figure. When this person is the landlord or owner (side "landlord"/"seller"), the offers in the chat are tenants' or buyers' offers on THEIR unit: one they turn down does not make them a lead, and "65k rejected, 70k on 2 cheques accepted" is "agreed" at 70000. value_aed = the offered or agreed annual rent (or price), not their budget, once there is an offer. unit: always give building and unit number if they appear anywhere in the chat.
confidence: 0.9+ when the chat says it plainly; under 0.8 when you are inferring (unclear who accepted, figures that could be a budget or an offer, a deal mentioned in passing).
Sourcing: when ${operatorName} is the one asking THIS person (usually another agent) for a unit or stock he doesn't have ("do you have anything in Costa Brava?", "any 2BR in Forte available?"), fill "sourcing", and "deal" is null: this person is a supplier, not his client, and their unit isn't his client's offer. Their reply with units still goes in "listings". Sourcing is ONLY when ${operatorName} himself wrote the request (copy his exact words into "his_words"). It is null when THEY ask him for a unit (even an agent asking for their client: that is a co-broke lead), when an owner offers him their unit, and when a client tells him what they want.
Promises: everything ${operatorName} told THIS person he would do that the chat does not show he has done yet: send options/details/photos/the contract, check with the owner or landlord and come back, call them, arrange or confirm a viewing, get keys or documents, keep them posted. Only his own commitments (never theirs), only ones still owed: if a later message of his shows it done (he sent the options, came back with the answer), leave it out. "tomorrow"/"tonight"/"Sunday" become real dates from the message date; "tonight" = 20:00. Empty list if none.
Listings: only specific units with a building AND a unit number that someone shared (an owner offering their unit, an agent sending one, or ${operatorName} sending options). Prices in AED as plain numbers (130k = 130000).
Only what the chat says. Never invent numbers, names, dates or units. Use [] and null when unknown.${corrections.length ? `\n\n${operatorName} has corrected where you filed deals before. Learn from it (same kind of chat, same answer):\n${corrections.join('\n')}` : ''}`;
}

const STATUSES = new Set(['proposed', 'confirmed', 'cancelled', 'done']);
const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 80)).filter((x): x is string => Boolean(x)).slice(0, 10) : []);

/** Pure: who this person is, as far as Hermes knows, for the deal reader. */
export function whoLine(c: { name?: unknown; contact_type?: unknown; type_source?: unknown } | null, op: string): string {
  const name = typeof c?.name === 'string' && c.name ? c.name : 'unknown';
  const type = typeof c?.contact_type === 'string' ? c.contact_type : null;
  const by = c?.type_source === 'imran' ? `${op} marked them` : 'Hermes guessed';
  const role = type === 'other' ? 'personal / not business' : type;
  if (role) return `WHO THIS IS: ${name}: ${role} (${by}${c?.type_source === 'imran' ? ': certain' : ''}).`;
  if (agentSignature(name)) return `WHO THIS IS: ${name}: an agent (company in their name).`;
  return `WHO THIS IS: ${name}: not known yet, work it out from the chat.`;
}

/** Pure: his words really are in one of his own messages (the reader didn't invent the request). */
export function heAsked(words: string | null | undefined, chat: Array<{ sender_type: string; content_text: string | null }>): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const w = norm(words ?? '');
  if (w.length < 6) return false;
  const probe = w.split(' ').slice(0, 8).join(' ');
  return chat.some((m) => m.sender_type !== 'customer' && norm(m.content_text ?? '').includes(probe));
}

export function parseSourcing(raw: unknown): LeadInfo['sourcing'] {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const wanted = typeof r.wanted === 'string' ? r.wanted.trim().slice(0, 120) : '';
  if (!wanted) return null;
  const forClient = typeof r.for_client === 'string' && r.for_client.trim() ? r.for_client.trim().slice(0, 60) : null;
  const hisWords = typeof r.his_words === 'string' ? r.his_words.trim().slice(0, 300) : null;
  return { wanted, for_client: forClient, his_words: hisWords };
}

export function parseLeadInfo(raw: string, links: PortalLink[]): LeadInfo | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(m[0]) as Record<string, unknown>; } catch { return null; }
  const viewings: Viewing[] = [];
  for (const v of Array.isArray(j.viewings) ? j.viewings : []) {
    const x = v as Record<string, unknown>;
    const date = typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) ? x.date : null;
    const time = typeof x.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x.time) ? x.time : null;
    const status = typeof x.status === 'string' && STATUSES.has(x.status) ? (x.status as Viewing['status']) : null;
    if (!date || !status) continue;
    viewings.push({ date, time, place: str(x.place, 120) ?? 'the property', status });
  }
  const purpose = j.purpose === 'rent' || j.purpose === 'buy' ? j.purpose : null;
  const furnishing = str(j.furnishing, 20);
  return {
    purpose,
    enquired_about: str(j.enquired_about),
    areas: list(j.areas),
    buildings: list(j.buildings),
    bedrooms: str(j.bedrooms, 40),
    budget: str(j.budget, 80),
    move_in: str(j.move_in, 60),
    cheques: str(j.cheques, 40),
    furnishing: furnishing && ['furnished', 'unfurnished', 'either'].includes(furnishing) ? furnishing : null,
    other: str(j.other, 300),
    wants_other_options: j.wants_other_options === true,
    viewings: viewings.slice(0, 10),
    portal_links: links,
    deal: parseDeal(j.deal),
    listings: parseListings(j.listings),
    sourcing: parseSourcing(j.sourcing),
    promises: parsePromises(j.promises),
    hot: str(j.hot, 120),
  };
}

// ------------------------------------------------------------
// Viewings → to-dos (pure planning, then the writes)
// ------------------------------------------------------------

export function viewingKey(v: Pick<Viewing, 'date' | 'place'>): string {
  return `${v.date}|${v.place.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

export interface ExistingViewingTask {
  id: string;
  viewing_key: string | null;
  due_at: string;
  status: string;
  title: string;
  /** When he last changed it himself (phone app). The reader only moves it again for chat news after that. */
  hand_set_at?: string | null;
}

/** Pure: he set this by hand and the chat has said nothing since, so his time stands. */
export function heldByHim(e: Pick<ExistingViewingTask, 'hand_set_at'>, lastMessageAt: number | null | undefined): boolean {
  if (!e.hand_set_at) return false;
  return !(lastMessageAt && lastMessageAt > Date.parse(e.hand_set_at));
}

export interface ViewingPlan {
  create: { key: string; title: string; due_at: string; priority: number; reason: string; after: boolean }[];
  update: { id: string; title: string; due_at: string }[];
  cancel: string[];
}

export function planViewings(
  viewings: Viewing[],
  existing: ExistingViewingTask[],
  ctx: { timezone: string; now: Date; who: string; details: string; lastMessageAt?: number | null },
): ViewingPlan {
  const plan: ViewingPlan = { create: [], update: [], cancel: [] };
  const live = new Map<string, Viewing>();
  // Only a viewing both sides agreed, with a day AND a time, goes on the calendar.
  for (const v of viewings) if (v.status === 'confirmed' && v.time) live.set(viewingKey(v), v);
  // Mentioned but not (or no longer) agreed: any slot already booked for it comes off.
  const unagreed = new Set(viewings.filter((v) => !(v.status === 'confirmed' && v.time) && v.status !== 'done').map(viewingKey));
  const cancelled = new Set(viewings.filter((v) => v.status === 'cancelled').map(viewingKey));
  const open = existing.filter((e) => e.status === 'open' && e.viewing_key);

  for (const [key, v] of live) {
    const due = localToUtcIso(v.date, v.time ?? '12:00', ctx.timezone);
    if (Date.parse(due) < ctx.now.getTime() - 2 * 3600_000) continue; // already happened
    const title = `Viewing: ${v.place}`;
    const mine = open.find((e) => e.viewing_key === key);
    if (mine) {
      if (!heldByHim(mine, ctx.lastMessageAt) && (mine.title !== title || Math.abs(Date.parse(mine.due_at) - Date.parse(due)) > 60_000)) plan.update.push({ id: mine.id, title, due_at: due });
    } else if (!existing.some((e) => e.viewing_key === key)) {
      const soon = Date.parse(due) - ctx.now.getTime() < 2 * 86400_000;
      plan.create.push({ key, title, due_at: due, priority: soon ? 1 : 2, reason: `With ${ctx.who}. ${ctx.details}`.trim(), after: false });
    }
    const afterKey = `${key}|after`;
    const afterDue = new Date(Date.parse(due) + 2 * 3600_000).toISOString();
    const after = open.find((e) => e.viewing_key === afterKey);
    {
      if (after) {
        if (!heldByHim(after, ctx.lastMessageAt) && !(mine && heldByHim(mine, ctx.lastMessageAt)) && Math.abs(Date.parse(after.due_at) - Date.parse(afterDue)) > 60_000) plan.update.push({ id: after.id, title: after.title, due_at: afterDue });
      } else if (!existing.some((e) => e.viewing_key === afterKey)) {
        plan.create.push({ key: afterKey, title: `How did the viewing go? ${v.place}`, due_at: afterDue, priority: 2, reason: `Ask ${ctx.who} how the viewing went, then update the owner.`, after: true });
      }
    }
  }
  // Talked about but not agreed: a follow-up to pin down the time (on the calendar), not a booking.
  for (const v of viewings) {
    const key = viewingKey(v);
    if (!unagreed.has(key) || live.has(key) || cancelled.has(key) || v.status === 'cancelled') continue;
    if (Date.parse(localToUtcIso(v.date, '23:59', ctx.timezone)) < ctx.now.getTime()) continue; // that day has passed
    const confirmKey = `${key}|confirm`;
    if (existing.some((e) => e.viewing_key === confirmKey)) continue;
    // One "confirm the time" job per person is enough, however many places were talked about.
    if (existing.some((e) => e.status === 'open' && (e.viewing_key ?? '').endsWith('|confirm')) || plan.create.some((c) => c.key.endsWith('|confirm'))) continue;
    plan.create.push({
      key: confirmKey, title: `Confirm viewing time: ${v.place}`, due_at: new Date(ctx.now.getTime() + 3600_000).toISOString(), priority: 2,
      reason: `${ctx.who} talked about viewing ${v.place}${v.time ? ` around ${v.date} ${v.time}` : ` on ${v.date}`}, but no time is agreed yet. ${ctx.details}`.trim(), after: true,
    });
  }
  // Cancelled in the chat, or moved to another day (same place, new date). A viewing that's
  // simply missing from this read is left alone: older messages may be outside the window.
  const placeOf = (key: string) => key.slice(key.indexOf('|') + 1);
  const livePlaces = new Set([...live.keys()].map(placeOf));
  for (const e of open) {
    if (e.viewing_key!.endsWith('|confirm')) {
      // Agreed now (it's booked) or called off: the "confirm the time" follow-up is done.
      const base = e.viewing_key!.replace(/\|confirm$/, '');
      if (live.has(base) || cancelled.has(base)) plan.cancel.push(e.id);
      continue;
    }
    const base = e.viewing_key!.replace(/\|after$/, '');
    const moved = !live.has(base) && livePlaces.has(placeOf(base));
    if (cancelled.has(base) || moved || (unagreed.has(base) && !live.has(base))) plan.cancel.push(e.id);
  }
  return plan;
}

function detailsLine(info: LeadInfo): string {
  return [
    info.enquired_about && `Enquired about ${info.enquired_about}.`,
    info.budget && `Budget ${info.budget}.`,
    info.move_in && `Move-in ${info.move_in}.`,
    info.cheques && `${info.cheques}.`,
    info.portal_links[0] && `Lead from ${info.portal_links[0].portal === 'propertyfinder' ? 'Property Finder' : info.portal_links[0].portal[0].toUpperCase() + info.portal_links[0].portal.slice(1)}: ${info.portal_links[0].url}`,
  ].filter(Boolean).join(' ');
}

// ------------------------------------------------------------
// The run
// ------------------------------------------------------------

export async function analyzeLead(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  conversationId: string,
  opts: { operatorName: string; timezone: string; now?: Date },
): Promise<LeadInfo | null> {
  const now = opts.now ?? new Date();
  try {
    const config = await loadAiConfig(db, accountId, { requireActive: false });
    if (!config) return null;
    const [{ data: rows }, { data: contact }, { count }] = await Promise.all([
      db.from('messages').select('sender_type, content_text, created_at').eq('conversation_id', conversationId)
        .eq('content_type', 'text').order('created_at', { ascending: false }).limit(LEAD_MESSAGES),
      db.from('contacts').select('name, phone, contact_type, type_source, lead_info, hot_alert_at').eq('account_id', accountId).eq('id', contactId).maybeSingle(),
      db.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId),
    ]);
    const chat = ((rows ?? []) as TranscriptRow[]).reverse();
    const text = transcript(chat, opts.operatorName, opts.timezone);
    if (!text) {
      await db.from('contacts').update({ lead_info_at: now.toISOString(), lead_check_needed: false }).eq('account_id', accountId).eq('id', contactId);
      return null;
    }
    const links = extractPortalLinks(chat.map((r) => r.content_text ?? '').join('\n'));
    const todayLine = now.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: opts.timezone });
    const result = await generateReply({
      config,
      systemPrompt: buildLeadPrompt(opts.operatorName, todayLine, await loadCorrections(db, accountId).catch(() => []))
        + (await knowHowSection(db, accountId, opts.operatorName).catch(() => '')),
      messages: [{ role: 'user', content: `${whoLine(contact, opts.operatorName)}\n\nCONVERSATION (oldest first):\n${text}` }],
    });
    const info = parseLeadInfo(result.text, links);
    if (!info) return null;
    // Vague places ("this unit") get the listing they enquired about instead.
    for (const v of info.viewings) {
      if (/^(this|the|that)\b|^(unit|property|apartment|flat|place)$/i.test(v.place.trim())) v.place = info.enquired_about ?? (info.buildings[0] ? info.buildings[0] : 'the property');
    }

    await db.from('contacts').update({
      lead_info: info, lead_info_at: now.toISOString(), lead_info_messages: count ?? 0, lead_check_needed: false,
    }).eq('account_id', accountId).eq('id', contactId);

    const viewingTasks = (cols: string) => db.from('tasks').select(cols)
      .eq('account_id', accountId).eq('contact_id', contactId).not('viewing_key', 'is', null).limit(100);
    const first = await viewingTasks('id, viewing_key, due_at, status, title, hand_set_at');
    // Before migration 123 there's no hand_set_at: read without it rather than lose the existing viewings.
    const existing = first.error ? (await viewingTasks('id, viewing_key, due_at, status, title')).data : first.data;
    const who = (contact?.name as string | null) || (contact?.phone as string | null) || 'the client';
    const plan = planViewings(info.viewings, (existing ?? []) as unknown as ExistingViewingTask[], { timezone: opts.timezone, now, who, details: detailsLine(info), lastMessageAt: chat.length ? Date.parse(chat[chat.length - 1].created_at) : null });
    for (const c of plan.create) {
      await db.from('tasks').insert({
        account_id: accountId, contact_id: contactId, type: c.after ? 'call' : 'viewing', title: c.title, reason: c.reason,
        due_at: c.due_at, priority: c.priority, source: 'assistant', viewing_key: c.key,
      });
    }
    for (const u of plan.update) await db.from('tasks').update({ title: u.title, due_at: u.due_at }).eq('id', u.id);
    if (plan.cancel.length) await db.from('tasks').update({ status: 'cancelled', completed_at: now.toISOString() }).in('id', plan.cancel);

    // File it: the deal and its stage, units shared, and what they're looking for.
    const type = (contact?.contact_type as string | null) ?? null;
    if (type !== 'other') {
      // Only a request he really wrote, to an agent (or someone not typed yet): never an owner offering him a unit.
      if (info.sourcing && !(heAsked(info.sourcing.his_words, chat) && (type === 'agent' || type === null))) info.sourcing = null;
      if (info.sourcing) await chaseSource(db, accountId, contactId, who, info.sourcing, type).catch((e) => console.error('[hermes/lead] sourcing:', e));
      if (info.deal && !info.sourcing) await fileDeal(db, accountId, contactId, conversationId, who, info.deal).catch((e) => console.error('[hermes/lead] deal:', e));
      if (info.listings.length) await fileListings(db, accountId, contactId, type, who, info.listings).catch((e) => console.error('[hermes/lead] listings:', e));
      if (type !== 'agent' && !info.sourcing) {
        await fileRequirement(db, accountId, contactId, {
          purpose: info.purpose === 'buy' ? 'buy' : info.purpose === 'rent' ? 'rent' : null,
          areas: info.areas, buildings: info.buildings, bedrooms: info.bedrooms, budget: info.budget, move_in: info.move_in, other: info.other,
        }).catch((e) => console.error('[hermes/lead] requirement:', e));
      }
    }
    // What he said he'd do: a job each, due when he said; ticked off once the chat shows it done.
    if (type !== 'other') {
      const promises = info.promises.filter((p) => !p.his_words || heAsked(p.his_words, chat));
      const mine = chat.filter((m) => m.sender_type !== 'customer').map((m) => Date.parse(m.created_at)).filter(Number.isFinite);
      await syncPromises(db, accountId, contactId, who, promises, { timezone: opts.timezone, now, lastFromHimAt: mine.length ? Math.max(...mine) : null })
        .catch((e) => console.error('[hermes/lead] promises:', e));
    }
    // Rental enquiry: keep on top of it against the move-in date.
    if (info.purpose === 'rent' && (type === 'tenant' || type === null)) {
      const lastMsg = chat[chat.length - 1];
      const recent = lastMsg ? now.getTime() - Date.parse(lastMsg.created_at) < 3 * 86400_000 : false;
      await syncMoveIn(db, accountId, contactId, {
        moveIn: info.move_in, who, wants: detailsLine(info), timezone: opts.timezone, now, askIfMissing: recent,
      }).catch((e) => console.error('[hermes/lead] move-in:', e));
    }

    // Ready to act and waiting on him: bring it to his attention now.
    if (type !== 'other') {
      const last = chat[chat.length - 1];
      const prev = (contact?.lead_info as { deal?: { stage?: string } | null } | null)?.deal?.stage ?? null;
      const why = hotReason({
        aiHot: info.hot, prevStage: prev, newStage: info.deal?.stage ?? null,
        lastFromThem: last?.sender_type === 'customer', lastAt: last ? Date.parse(last.created_at) : NaN,
        now: now.getTime(), lastAlertAt: contact?.hot_alert_at ? Date.parse(contact.hot_alert_at as string) : null,
      });
      if (why) {
        await alertHot(db, accountId, {
          contactId, conversationId, who, phone: (contact?.phone as string | null) ?? null, why,
          said: last?.content_text ?? null, timezone: opts.timezone,
        }, now).catch((e) => console.error('[hermes/lead] hot alert:', e));
      }
    }
    return info;
  } catch (err) {
    console.error('[hermes/lead] failed:', (err as Error).message);
    return null;
  }
}

/** Mark a chat for a look on the next tick (his own messages: he often confirms the viewing himself). */
export async function flagLeadCheck(db: SupabaseClient, accountId: string, contactId: string, text: string | null): Promise<void> {
  if (!text || !mightMatter(text)) return;
  await db.from('contacts').update({ lead_check_needed: true }).eq('account_id', accountId).eq('id', contactId);
}

/**
 * He asked an agent for a unit he doesn't have. Mark them as an agent (unless he typed them),
 * drop any client deal Hermes opened for them by mistake, and give him one job to chase them.
 */
export async function chaseSource(db: SupabaseClient, accountId: string, contactId: string, who: string, src: NonNullable<LeadInfo['sourcing']>, type: string | null): Promise<void> {
  if (!type) await db.from('contacts').update({ contact_type: 'agent' }).eq('account_id', accountId).eq('id', contactId).is('contact_type', null);
  // A deal Hermes opened on its own for this chat (never one he moved or edited) goes.
  const { data: wrong } = await db.from('deals').select('id').eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'open')
    .eq('notes', 'Opened by Hermes from the WhatsApp chat.').eq('value', 0);
  const ids = (wrong ?? []).map((d) => d.id as string);
  if (ids.length) {
    await db.from('tasks').update({ status: 'cancelled', completed_at: new Date().toISOString() }).in('deal_id', ids).in('status', ['open', 'snoozed']);
    await db.from('deals').delete().in('id', ids);
  }
  const key = `source|${contactId}`;
  const { data: have } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).in('status', ['open', 'snoozed']).maybeSingle();
  const title = `Chase ${who} for ${src.wanted}${src.for_client ? ` (for ${src.for_client})` : ''}`;
  if (have) { await db.from('tasks').update({ title }).eq('id', have.id); return; }
  await db.from('tasks').insert({
    account_id: accountId, contact_id: contactId, type: 'whatsapp', source: 'assistant', priority: 2, plan_key: key,
    title, reason: `You asked ${who} for ${src.wanted}. Chase them if they haven't come back.`,
    due_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
  });
}
