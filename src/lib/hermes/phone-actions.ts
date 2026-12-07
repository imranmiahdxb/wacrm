// ============================================================
// What Imran does from the phone app, applied everywhere at once:
// the task, its follow-ups and Google Calendar (synced straight away).
//   done · snooze · reschedule a viewing · cancel a viewing ·
//   confirm a viewing time (from a "Confirm viewing time" follow-up)
// A viewing he moves by hand keeps his time until the chat says
// something newer; then the reader updates it as usual.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncCalendar } from '@/lib/google/calendar';
import { localToUtcIso } from './tasks';

export type PhoneAction =
  | { action: 'done' }
  | { action: 'snooze'; hours: number }
  | { action: 'reschedule'; date: string; time: string }
  | { action: 'cancel_viewing' }
  | { action: 'confirm_viewing'; date: string; time: string }
  /** Undo a swipe: back to open, at the time it had. */
  | { action: 'reopen'; due_at: string | null };

type Result = { ok: true } | { ok: false; error: string; status: number };

/** Update a task; if the hand_set_at column isn't there yet (before migration 123), without it. */
async function patchTask(db: SupabaseClient, ids: string[], patch: Record<string, unknown>) {
  const { error } = await db.from('tasks').update(patch).in('id', ids);
  if (error && 'hand_set_at' in patch) {
    const rest = { ...patch };
    delete rest.hand_set_at;
    await db.from('tasks').update(rest).in('id', ids);
  }
}

const DATE = /^20\d{2}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Pure: a valid action, or null. */
export function parsePhoneAction(x: unknown): PhoneAction | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  switch (r.action) {
    case 'done':
    case 'cancel_viewing':
      return { action: r.action };
    case 'snooze': {
      const h = Number(r.hours);
      return Number.isFinite(h) && h >= 1 && h <= 24 * 30 ? { action: 'snooze', hours: h } : null;
    }
    case 'reschedule':
    case 'confirm_viewing':
      return typeof r.date === 'string' && DATE.test(r.date) && typeof r.time === 'string' && TIME.test(r.time)
        ? { action: r.action, date: r.date, time: r.time }
        : null;
    case 'reopen':
      return r.due_at === null || (typeof r.due_at === 'string' && !Number.isNaN(Date.parse(r.due_at)))
        ? { action: 'reopen', due_at: (r.due_at as string | null) ?? null }
        : null;
    default:
      return null;
  }
}

/** Pure: the place in a viewing task's title. */
export function placeOf(title: string): string {
  return title.replace(/^(Viewing|Confirm viewing time|How did the viewing go\?):?\s*/i, '').trim();
}

export async function applyPhoneAction(
  db: SupabaseClient, accountId: string, taskId: string, a: PhoneAction, timezone: string, now = new Date(),
): Promise<Result> {
  const { data: t } = await db.from('tasks').select('id, contact_id, type, title, reason, due_at, status, viewing_key')
    .eq('account_id', accountId).eq('id', taskId).maybeSingle();
  if (!t) return { ok: false, error: 'Task not found', status: 404 };
  if (a.action === 'reopen') {
    await db.from('tasks').update({ status: 'open', completed_at: null, due_at: a.due_at }).eq('id', taskId);
    await syncCalendar(db, accountId, now).catch((e) => console.error('[hermes/phone] calendar:', (e as Error).message));
    return { ok: true };
  }
  if (t.status !== 'open') return { ok: false, error: 'Already closed', status: 409 };
  const at = now.toISOString();
  const key = (t.viewing_key as string | null) ?? null;
  const base = key?.replace(/\|(after|confirm)$/, '') ?? null;

  // The viewing and its "how did it go" follow-up, for viewing actions.
  async function pair() {
    if (!base) return [];
    const { data } = await db.from('tasks').select('id, viewing_key, due_at').eq('account_id', accountId)
      .eq('contact_id', t!.contact_id).eq('status', 'open').in('viewing_key', [base, `${base}|after`]);
    return (data ?? []) as { id: string; viewing_key: string; due_at: string }[];
  }

  switch (a.action) {
    case 'done':
      await db.from('tasks').update({ status: 'done', completed_at: at }).eq('id', taskId);
      break;
    case 'snooze':
      await patchTask(db, [taskId], { due_at: new Date(now.getTime() + a.hours * 3600_000).toISOString(), hand_set_at: at });
      break;
    case 'reschedule': {
      const due = localToUtcIso(a.date, a.time, timezone);
      if (t.type !== 'viewing') {
        await patchTask(db, [taskId], { due_at: due, hand_set_at: at });
        break;
      }
      for (const p of await pair()) {
        const when = p.viewing_key.endsWith('|after') ? new Date(Date.parse(due) + 2 * 3600_000).toISOString() : due;
        await patchTask(db, [p.id], { due_at: when, hand_set_at: at });
      }
      break;
    }
    case 'cancel_viewing': {
      const ids = t.type === 'viewing' ? (await pair()).map((p) => p.id) : [taskId];
      await db.from('tasks').update({ status: 'cancelled', completed_at: at }).in('id', ids.length ? ids : [taskId]);
      break;
    }
    case 'confirm_viewing': {
      if (!key?.endsWith('|confirm')) return { ok: false, error: 'Not a viewing to confirm', status: 400 };
      const place = placeOf(t.title as string);
      const due = localToUtcIso(a.date, a.time, timezone);
      const newKey = `${a.date}|${base!.split('|').slice(1).join('|')}`;
      await db.from('tasks').update({ status: 'done', completed_at: at }).eq('id', taskId);
      const soon = Date.parse(due) - now.getTime() < 2 * 86400_000;
      const rows = [
        { account_id: accountId, contact_id: t.contact_id, type: 'viewing', source: 'assistant', title: `Viewing: ${place}`, reason: t.reason, due_at: due, priority: soon ? 1 : 2, viewing_key: newKey, hand_set_at: at },
        { account_id: accountId, contact_id: t.contact_id, type: 'call', source: 'assistant', title: `How did the viewing go? ${place}`, reason: 'Ask how the viewing went, then update the owner.', due_at: new Date(Date.parse(due) + 2 * 3600_000).toISOString(), priority: 2, viewing_key: `${newKey}|after`, hand_set_at: at },
      ];
      const { error } = await db.from('tasks').insert(rows);
      if (error) {
        await db.from('tasks').insert(rows.map((r) => {
          const copy: Record<string, unknown> = { ...r };
          delete copy.hand_set_at;
          return copy;
        }));
      }
      break;
    }
  }

  await syncCalendar(db, accountId, now).catch((e) => console.error('[hermes/phone] calendar:', (e as Error).message));
  return { ok: true };
}
