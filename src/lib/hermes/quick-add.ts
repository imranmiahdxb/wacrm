// ============================================================
// Quick add from the phone: a viewing, a follow-up or a note for
// someone, in a few taps. A viewing gets its "how did it go?"
// follow-up like the ones Hermes books, and both go to Google
// Calendar straight away.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncCalendar } from '@/lib/google/calendar';
import { localToUtcIso } from './tasks';

export type QuickAdd =
  | { kind: 'viewing'; contact_id: string; place: string; date: string; time: string }
  | { kind: 'followup'; contact_id: string | null; text: string; date: string; time: string }
  | { kind: 'note'; contact_id: string; text: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^20\d{2}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function text(x: unknown, max: number): string | null {
  return typeof x === 'string' && x.trim() ? x.trim().replace(/\s+/g, ' ').slice(0, max) : null;
}

/** Pure: a valid quick add, or null. */
export function parseQuickAdd(x: unknown): QuickAdd | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  const contact = typeof r.contact_id === 'string' && UUID.test(r.contact_id) ? r.contact_id : null;
  const when = typeof r.date === 'string' && DATE.test(r.date) && typeof r.time === 'string' && TIME.test(r.time);
  if (r.kind === 'viewing') {
    const place = text(r.place, 120);
    return contact && place && when ? { kind: 'viewing', contact_id: contact, place, date: r.date as string, time: r.time as string } : null;
  }
  if (r.kind === 'followup') {
    const t = text(r.text, 200);
    return t && when ? { kind: 'followup', contact_id: contact, text: t, date: r.date as string, time: r.time as string } : null;
  }
  if (r.kind === 'note') {
    const t = text(r.text, 2000);
    return contact && t ? { kind: 'note', contact_id: contact, text: t } : null;
  }
  return null;
}

/** Pure: the key a viewing gets, the same as the chat reader's. */
export function quickViewingKey(date: string, place: string): string {
  return `${date}|${place.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;
}

export async function applyQuickAdd(
  db: SupabaseClient, accountId: string, userId: string, q: QuickAdd, timezone: string, now = new Date(),
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  if (q.contact_id) {
    const { data: c } = await db.from('contacts').select('id').eq('account_id', accountId).eq('id', q.contact_id).maybeSingle();
    if (!c) return { ok: false, error: 'Contact not found', status: 404 };
  }
  const at = now.toISOString();
  if (q.kind === 'note') {
    const { error } = await db.from('contact_notes').insert({ account_id: accountId, user_id: userId, contact_id: q.contact_id, note_text: q.text });
    return error ? { ok: false, error: 'Could not save', status: 500 } : { ok: true };
  }
  const due = localToUtcIso(q.date, q.time, timezone);
  if (q.kind === 'followup') {
    const { error } = await db.from('tasks').insert({ account_id: accountId, contact_id: q.contact_id, type: 'callback', source: 'user', priority: 2, title: q.text, due_at: due, hand_set_at: at });
    if (error) return { ok: false, error: 'Could not save', status: 500 };
  } else {
    const key = quickViewingKey(q.date, q.place);
    const soon = Date.parse(due) - now.getTime() < 2 * 86400_000;
    const { error } = await db.from('tasks').insert([
      { account_id: accountId, contact_id: q.contact_id, type: 'viewing', source: 'user', priority: soon ? 1 : 2, title: `Viewing: ${q.place}`, due_at: due, viewing_key: key, hand_set_at: at },
      { account_id: accountId, contact_id: q.contact_id, type: 'call', source: 'user', priority: 2, title: `How did the viewing go? ${q.place}`, reason: 'Ask how the viewing went, then update the owner.', due_at: new Date(Date.parse(due) + 2 * 3600_000).toISOString(), viewing_key: `${key}|after`, hand_set_at: at },
    ]);
    if (error) return { ok: false, error: 'Could not save', status: 500 };
  }
  await syncCalendar(db, accountId, now).catch((e) => console.error('[hermes/quick-add] calendar:', (e as Error).message));
  return { ok: true };
}
