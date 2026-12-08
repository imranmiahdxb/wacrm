// ============================================================
// Promise keeper. In Dubai, if you say you'll do something you do it.
// Every time Imran tells someone he'll do something ("I'll send you
// options tonight", "let me check with the owner and come back"), it
// becomes a job due when he said. When the chat shows he did it, the
// job ticks itself off. Promises rank just under hot leads.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { localToUtcIso } from './tasks';

export interface Promise_ { what: string; due: string | null; his_words: string | null }

/** Pure: parse the reader's promises. */
export function parsePromises(raw: unknown): Promise_[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 6).flatMap((x) => {
    if (!x || typeof x !== 'object') return [];
    const r = x as Record<string, unknown>;
    const what = typeof r.what === 'string' ? r.what.replace(/\s+/g, ' ').trim().slice(0, 140) : '';
    if (what.length < 4) return [];
    const due = typeof r.due === 'string' && /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(r.due.trim()) ? r.due.trim() : null;
    const his = typeof r.his_words === 'string' ? r.his_words.trim().slice(0, 300) : null;
    return [{ what, due, his_words: his }];
  });
}

/** Pure: a stable key for "the same promise" (first meaningful words). */
export function promiseSlug(what: string): string {
  const stop = new Set(['the', 'a', 'an', 'to', 'you', 'your', 'them', 'him', 'her', 'and', 'for', 'of', 'with', 'on', 'in', 'back', 'some', 'any']);
  return what.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(' ').filter((w) => w.length > 1 && !stop.has(w)).slice(0, 5).join('-');
}

/** Pure: two promises are the same if most of their key words overlap. */
export function samePromise(a: string, b: string): boolean {
  const A = new Set(a.split('-').filter(Boolean));
  const B = new Set(b.split('-').filter(Boolean));
  if (!A.size || !B.size) return false;
  const shared = [...A].filter((w) => B.has(w)).length;
  return shared / Math.min(A.size, B.size) >= 0.6;
}

/** Pure: when it's due. His day and time; a day alone means 10:00; nothing said means in 3 hours, kept within 09:00–21:00. */
export function promiseDue(due: string | null, timezone: string, now: Date): string {
  if (due) {
    const [d, t] = due.split(' ');
    const iso = localToUtcIso(d, t ?? '10:00', timezone);
    return Date.parse(iso) < now.getTime() ? now.toISOString() : iso;
  }
  const at = new Date(now.getTime() + 3 * 3600_000);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(at));
  if (hour >= 9 && hour < 21) return at.toISOString();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(hour >= 21 ? new Date(at.getTime() + 12 * 3600_000) : at);
  return localToUtcIso(day, '10:00', timezone);
}

/**
 * Bring his promises to this person up to date: new ones become jobs, changed times move,
 * and ones the chat shows he's done tick off (only once he has messaged them since).
 */
export async function syncPromises(
  db: SupabaseClient, accountId: string, contactId: string, who: string, promises: Promise_[],
  opts: { timezone: string; now: Date; lastFromHimAt: number | null },
): Promise<void> {
  const { data: open } = await db.from('tasks').select('id, plan_key, due_at, created_at').eq('account_id', accountId)
    .eq('contact_id', contactId).like('plan_key', `promise|${contactId}|%`).in('status', ['open', 'snoozed']);
  const openList = (open ?? []) as Array<{ id: string; plan_key: string; due_at: string | null; created_at: string }>;
  const slugOf = (k: string) => k.split('|')[2] ?? '';
  const kept = new Set<string>();
  for (const p of promises) {
    const slug = promiseSlug(p.what);
    if (!slug) continue;
    const have = openList.find((t) => samePromise(slugOf(t.plan_key), slug));
    const title = `You told ${who} you'd ${p.what.replace(/^(i'?ll|i will|to)\s+/i, '')}`;
    const reason = p.his_words ? `You said: "${p.his_words}"` : null;
    if (have) {
      kept.add(have.id);
      const patch: Record<string, unknown> = { title, reason };
      if (p.due) patch.due_at = promiseDue(p.due, opts.timezone, opts.now);
      await db.from('tasks').update(patch).eq('id', have.id);
      continue;
    }
    const key = `promise|${contactId}|${slug}`;
    const { data: done } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).limit(1).maybeSingle();
    if (done) continue; // kept or dropped before: don't bring it back
    await db.from('tasks').insert({
      account_id: accountId, contact_id: contactId, type: 'whatsapp', source: 'assistant', priority: 1, plan_key: key,
      title, reason, due_at: promiseDue(p.due, opts.timezone, opts.now),
    });
  }
  // The reader no longer sees it as owed, and he has messaged them since: he kept it.
  for (const t of openList) {
    if (kept.has(t.id)) continue;
    if (opts.lastFromHimAt !== null && opts.lastFromHimAt > Date.parse(t.created_at)) {
      await db.from('tasks').update({ status: 'done', completed_at: opts.now.toISOString() }).eq('id', t.id);
    }
  }
}
