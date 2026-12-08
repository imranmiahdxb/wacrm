// ============================================================
// Auto-sort: Hermes works out who each new chat is and files it,
// without Imran doing anything.
//
// The first time someone untagged writes (and again after a few more
// messages if it still wasn't sure), the AI reads the conversation and
// decides: owner, tenant, buyer, investor, agent, or personal. When it
// is confident it tags them, fills in their name, links the building
// and unit they talk about, notes their timeline and books the next
// step. When it isn't sure it asks Imran one quick question on the Send
// list ("Needs you"), with its best guess, and tags nothing.
// Personal chats are tagged "other" and never touched again.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadLessons, lessonsSection } from './type-lessons';
import { agentSignature, knowHowSection } from './know-how';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { buildConversationContext } from '@/lib/ai/context';
import { computeCallback, humanDate } from './callbacks';
import { validCallback } from './notes-extract';
import { logActivity, todayIn } from './tasks';
import { scheduleFollowUp } from './cover';

export const SORT_TYPES = ['owner', 'tenant', 'buyer', 'investor', 'agent', 'personal'] as const;
export type SortType = (typeof SORT_TYPES)[number];

export const CONFIDENT = 0.75;
/** Look again after this many new messages if it wasn't sure. */
export const RESORT_AFTER_MESSAGES = 4;
export const DAILY_SORT_CAP = 150;

export interface SortDecision {
  type: SortType | null;
  confidence: number;
  name: string | null;
  units: Array<{ building: string; unit_no: string | null }>;
  intent: string | null;
  timeline: string | null;
  callback: ReturnType<typeof validCallback>;
  temperature: 'hot' | 'warm' | 'nurture' | 'cold' | null;
  question: string | null;
}

export function buildSortPrompt(operatorName: string, today: string, lessons = ''): string {
  return `You sort ${operatorName}'s WhatsApp chats for his CRM. ${operatorName} is a Dubai real estate broker (leasing and sales, mostly Downtown Dubai).
Today is ${today}. Read the conversation (messages from "assistant" are ${operatorName}; "user" is the other person) and decide who the other person is.

Types:
- owner: owns a property (landlord or seller)
- tenant: renting or wants to rent
- buyer: wants to buy to live in
- investor: buying for return
- agent: another broker or agency
- personal: friend, family, service provider, anything not business

Reply with JSON only:
{"type": "owner|tenant|buyer|investor|agent|personal|unknown",
 "confidence": 0.0-1.0,
 "name": "their name if they said it or signed it, else null",
 "units": [{"building": "...", "unit_no": "... or null"}],
 "intent": "short phrase, e.g. lease out 2BR, renew, sell, rent 1BR under 120k, or null",
 "timeline": "what they said about timing, in a few words, or null",
 "callback": null | {"kind":"tenant_leaving","leaveDate":"YYYY-MM-DD"} | {"kind":"renewed","tenancyEndDate"?:"YYYY-MM-DD"} | {"kind":"selling_later","saleDate":"YYYY-MM-DD"} | {"kind":"call_on","date":"YYYY-MM-DD","time"?:"HH:mm"} | {"kind":"tenancy_end","tenancyEndDate":"YYYY-MM-DD"} | {"kind":"no_clear_answer","temperature":"hot|warm|nurture|cold"},
 "temperature": "hot|warm|nurture|cold or null",
 "question": "if confidence is under 0.75, one short question for ${operatorName} that would settle it, else null"}

Resolve relative dates ("March", "in 3 months") against today. Only give a callback when the messages give or clearly imply a timing.
Rules: use only what the messages say. Never invent a unit, a name or a date. A greeting alone is "unknown" with low confidence.${lessons}`;
}

function num(x: unknown): number {
  const n = typeof x === 'number' ? x : Number(x);
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}

function str(x: unknown, max = 120): string | null {
  return typeof x === 'string' && x.trim() && x.trim().toLowerCase() !== 'null' ? x.trim().slice(0, max) : null;
}

/** Reads the model's JSON. Anything unreadable becomes "unknown, not sure". */
export function parseSortDecision(text: string): SortDecision {
  const empty: SortDecision = { type: null, confidence: 0, name: null, units: [], intent: null, timeline: null, callback: null, temperature: null, question: null };
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return empty;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(m[0]);
  } catch {
    return empty;
  }
  const t = str(raw.type, 20)?.toLowerCase() ?? null;
  const type = (SORT_TYPES as readonly string[]).includes(t ?? '') ? (t as SortType) : null;
  const units = Array.isArray(raw.units)
    ? raw.units
        .map((u) => (u && typeof u === 'object' ? (u as Record<string, unknown>) : null))
        .filter((u): u is Record<string, unknown> => Boolean(u && str(u.building)))
        .slice(0, 3)
        .map((u) => ({ building: str(u.building, 80)!, unit_no: str(u.unit_no, 20) }))
    : [];
  const temp = str(raw.temperature, 10)?.toLowerCase();
  return {
    type,
    confidence: type ? num(raw.confidence) : 0,
    name: str(raw.name, 80),
    units,
    intent: str(raw.intent),
    timeline: str(raw.timeline),
    callback: validCallback(raw.callback),
    temperature: temp === 'hot' || temp === 'warm' || temp === 'nurture' || temp === 'cold' ? temp : null,
    question: str(raw.question, 200),
  };
}

/** Should this contact be sorted now? Pure, for tests. */
export function needsSorting(
  c: { contact_type: string | null; auto_sorted_at: string | null; auto_sort_messages: number | null; type_source?: string | null; type_recheck?: boolean | null },
  messagesNow: number,
): boolean {
  if (c.contact_type && c.type_recheck && c.type_source === 'ai') return true; // learnt more from his labels: look again
  if (c.contact_type) return false; // tagged already (by him or by us)
  if (!c.auto_sorted_at) return true; // never looked
  return messagesNow - (c.auto_sort_messages ?? 0) >= RESORT_AFTER_MESSAGES; // wasn't sure: look again with more to go on
}

const CONTACT_TYPE: Record<SortType, string> = {
  owner: 'owner', tenant: 'tenant', buyer: 'buyer', investor: 'investor', agent: 'agent', personal: 'other',
};

async function sortsToday(db: SupabaseClient, accountId: string): Promise<number> {
  const since = new Date(Date.now() - 86400_000).toISOString();
  const { count } = await db
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('action', 'auto_sort')
    .gte('created_at', since);
  return count ?? 0;
}

async function linkUnits(db: SupabaseClient, accountId: string, contactId: string, type: SortType, units: SortDecision['units']) {
  const role = type === 'owner' ? 'owner' : type === 'tenant' ? 'tenant' : type === 'buyer' || type === 'investor' ? 'buyer_interest' : null;
  if (!role) return;
  for (const u of units) {
    if (!u.unit_no) continue; // a building alone isn't enough to file a unit
    const { data: unit } = await db
      .from('units')
      .upsert({ account_id: accountId, building: u.building, unit_no: u.unit_no }, { onConflict: 'account_id,building,unit_no', ignoreDuplicates: false })
      .select('id')
      .single();
    if (unit?.id) {
      await db.from('contact_units').upsert(
        { account_id: accountId, contact_id: contactId, unit_id: unit.id, role },
        { onConflict: 'contact_id,unit_id,role', ignoreDuplicates: true },
      );
    }
  }
}

/**
 * Sorts one contact if it needs it. Returns what happened, for logging.
 * Never throws: a failure just leaves the contact for next time.
 */
export async function autoSortContact(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  conversationId: string,
  opts: { operatorName: string; timezone: string },
): Promise<'skipped' | 'tagged' | 'asked' | 'unsure'> {
  try {
    const { data: c } = await db
      .from('contacts')
      .select('id, name, phone, contact_type, auto_sorted_at, auto_sort_messages, do_not_contact, type_source, type_recheck')
      .eq('account_id', accountId)
      .eq('id', contactId)
      .maybeSingle();
    if (!c || c.do_not_contact) return 'skipped';
    const { count: msgCount } = await db.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId);
    if (!needsSorting(c, msgCount ?? 0)) return 'skipped';
    if ((await sortsToday(db, accountId)) >= DAILY_SORT_CAP) return 'skipped';
    // A company in their name ("Samantha | DAMAC Lagoons"): an agent, no AI needed.
    if (!c.contact_type && agentSignature(c.name as string | null)) {
      await db.from('contacts').update({
        contact_type: 'agent', type_source: 'ai', auto_sort_confidence: 0.9, auto_sorted_at: new Date().toISOString(),
        auto_sort_messages: msgCount ?? 0, auto_sort_note: 'Company in their name', type_recheck: false,
      }).eq('account_id', accountId).eq('id', contactId);
      return 'tagged';
    }

    const config = await loadAiConfig(db, accountId, { requireActive: false });
    if (!config) return 'skipped';
    const history = await buildConversationContext(db, conversationId, 20);
    if (!history.length) return 'skipped';
    const today = todayIn(opts.timezone);
    const result = await generateReply({ config, systemPrompt: buildSortPrompt(opts.operatorName, today, lessonsSection(await loadLessons(db, accountId).catch(() => []), opts.operatorName) + (await knowHowSection(db, accountId, opts.operatorName).catch(() => ''))), messages: history });
    const d = parseSortDecision(result.text);

    const label = c.name || c.phone;
    const now = new Date().toISOString();
    const patch: Record<string, unknown> = {
      auto_sorted_at: now,
      auto_sort_messages: msgCount ?? 0,
      auto_sort_note: [d.intent, d.timeline].filter(Boolean).join(' · ') || null,
      type_recheck: false,
    };
    const recheck = Boolean(c.contact_type);

    if (d.type && d.confidence >= CONFIDENT) {
      patch.contact_type = CONTACT_TYPE[d.type];
      patch.type_source = 'ai';
      patch.auto_sort_confidence = d.confidence;
      if (recheck) {
        // A second look after learning from his labels: just correct the type if it changed.
        await db.from('contacts').update(patch).eq('account_id', accountId).eq('id', contactId);
        if (patch.contact_type !== c.contact_type) {
          await logActivity(db, accountId, { actor: 'assistant', action: 'auto_sort', record_type: 'contact', record_id: contactId, payload: { contact: c.name || c.phone, type: d.type, was: c.contact_type, confidence: d.confidence, recheck: true } });
        }
        return 'tagged';
      }
      if (!c.name && d.name) patch.name = d.name;
      if (d.temperature && d.type !== 'personal') patch.temperature = d.temperature;
      await db.from('contacts').update(patch).eq('account_id', accountId).eq('id', contactId);
      if (d.type !== 'personal' && d.type !== 'agent') {
        await linkUnits(db, accountId, contactId, d.type, d.units);
        if (d.callback) {
          // One follow-up per person: moves the existing one instead of adding another.
          await scheduleFollowUp(db, accountId, contactId, label, d.callback, d.timeline ? `They said: ${d.timeline}` : null);
        }
      }
      await logActivity(db, accountId, {
        actor: 'assistant', action: 'auto_sort', record_type: 'contact', record_id: contactId,
        payload: { contact: label, type: d.type, confidence: d.confidence, intent: d.intent, timeline: d.timeline, units: d.units, callback_due: d.callback ? humanDate(computeCallback(d.callback, today).date) : null },
      });
      return 'tagged';
    }

    await db.from('contacts').update(patch).eq('account_id', accountId).eq('id', contactId);
    if (recheck) return 'unsure'; // keep the type it had
    await logActivity(db, accountId, {
      actor: 'assistant', action: 'auto_sort', record_type: 'contact', record_id: contactId,
      payload: { contact: label, type: d.type, confidence: d.confidence, unsure: true },
    });
    // Unsure, but there's something business-like to ask about: one question for Imran.
    if (d.question && d.type && d.type !== 'personal') {
      const { data: open } = await db
        .from('tasks').select('id').eq('account_id', accountId).eq('contact_id', contactId)
        .eq('type', 'approval').eq('source', 'assistant').eq('status', 'open').like('title', 'Who is%').limit(1).maybeSingle();
      if (!open) {
        await db.from('tasks').insert({
          account_id: accountId, contact_id: contactId, type: 'approval', source: 'assistant', priority: 2,
          title: `Who is ${label}?`,
          reason: `Best guess: ${d.type} (${Math.round(d.confidence * 100)}% sure). ${d.question}`,
          due_at: now,
        });
      }
      return 'asked';
    }
    return 'unsure';
  } catch (err) {
    console.error('[hermes/auto-sort] failed:', (err as Error).message);
    return 'skipped';
  }
}
