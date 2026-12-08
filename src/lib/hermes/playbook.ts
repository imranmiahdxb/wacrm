// ============================================================
// Playbook: how Imran actually works, learnt from his own messages.
//
// Once a week Hermes reads a few hundred of his real exchanges with
// owners, tenants, buyers and agents, plus what happened to his deals
// and jobs, and writes down his process: what he does when an owner
// offers a unit, when an enquiry comes in, around viewings, offers,
// contracts and move-ins — what he asks for, how fast, in what order —
// and where things tend to slip. His own rules (typed in Settings)
// always come first. The playbook is given to the parts of Hermes that
// decide the next step, so suggestions follow his way of working.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { loadAllExamples, sampleForGuide } from './style-profile';

const WEEK_MS = 7 * 86400_000;

export function buildPlaybookPrompt(operatorName: string): string {
  return `You are studying how ${operatorName}, a Dubai real estate broker (mostly leasing, some sales), actually works, so an assistant can run his week the way he would.
Below are real WhatsApp exchanges ("Them:" then "${operatorName}:") and a few numbers about his deals and jobs.

Write his PLAYBOOK. For each situation that appears in the material, 2–4 short bullets: what he does, what he asks for or sends, in what order, and how fast. Situations:
- An owner offers a unit (documents he collects, photos, pricing advice, how he gets it live)
- A new tenant or buyer enquiry (first reply, questions he asks first, options he sends)
- Viewings (how he arranges and confirms them, what he does after)
- Offers and negotiation
- Agreed → contract, Ejari, cheques, deposit, keys
- Move-in and after (handover, referrals, renewals)
- Agents sharing units or clients
Then two short sections:
What wins him deals: 3 bullets.
Where things slip: 3 bullets (what tends to be left hanging), from the evidence only.

Rules: only what the material shows, in plain words, no guessing; no names, numbers or addresses of clients; max 350 words; plain text with the headings above.`;
}

export interface PlaybookStats {
  dealsWon: number;
  dealsLost: number;
  openDeals: number;
  jobsDone30d: number;
  jobsExpired30d: number;
  listingsLive30d: number;
}

/** Pure: the numbers, as text for the model. */
export function statsBlock(s: PlaybookStats): string {
  return `Numbers (last 30 days unless said): deals won ${s.dealsWon}, lost ${s.dealsLost}, open now ${s.openDeals}; jobs done ${s.jobsDone30d}, jobs left to expire ${s.jobsExpired30d}; units taken live ${s.listingsLive30d}.`;
}

/** Pure: does the playbook need relearning? */
export function needsPlaybook(at: string | null | undefined, now = new Date()): boolean {
  return !at || now.getTime() - Date.parse(at) > WEEK_MS;
}

export async function refreshPlaybook(db: SupabaseClient, accountId: string, operatorName: string, now = new Date()): Promise<string | null> {
  const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  if (!config) return null;
  const rows = await loadAllExamples(db, accountId, 'client', 3000);
  if (rows.length < 30) return null;
  const since = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const stats: PlaybookStats = {
    dealsWon: await count(db.from('deals').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'won').gte('updated_at', since)),
    dealsLost: await count(db.from('deals').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'lost').gte('updated_at', since)),
    openDeals: await count(db.from('deals').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'open')),
    jobsDone30d: await count(db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'done').gte('completed_at', since)),
    jobsExpired30d: await count(db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'cancelled').eq('source', 'assistant').gte('completed_at', since)),
    listingsLive30d: await count(db.from('units').select('id', { count: 'exact', head: true }).eq('account_id', accountId).gte('live_at', since)),
  };
  const sample = sampleForGuide(rows);
  const text = sample.map((r) => `${r.context ? `Them: ${r.context.slice(-240).replace(/\n/g, ' ')}\n` : ''}${operatorName}: ${r.reply}`).join('\n---\n');
  try {
    const r = await generateReply({ config, systemPrompt: buildPlaybookPrompt(operatorName), messages: [{ role: 'user', content: `${statsBlock(stats)}\n\n${text}`.slice(0, 70_000) }] });
    const playbook = r.text.trim().slice(0, 4000);
    if (!playbook) return null;
    await db.from('assistant_settings').update({ playbook, playbook_at: now.toISOString() }).eq('account_id', accountId);
    return playbook;
  } catch (err) {
    console.error('[hermes/playbook] failed:', (err as Error).message);
    return null;
  }
}

/** The section given to the parts of Hermes that decide next steps. His own rules first. */
export async function playbookSection(db: SupabaseClient, accountId: string, operatorName: string): Promise<string> {
  const { data } = await db.from('assistant_settings').select('playbook, playbook_notes').eq('account_id', accountId).maybeSingle();
  const notes = (data?.playbook_notes as string | null)?.trim();
  const learnt = (data?.playbook as string | null)?.trim();
  if (!notes && !learnt) return '';
  return [
    `\n\nHOW ${operatorName.toUpperCase()} WORKS (follow his way when you suggest next steps):`,
    notes ? `His own rules (these win):\n${notes}` : '',
    learnt ? `Learnt from his messages:\n${learnt}` : '',
  ].filter(Boolean).join('\n');
}
