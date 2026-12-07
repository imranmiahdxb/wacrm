// ============================================================
// Imran checks the deals Hermes files: right, moved (other pipeline
// or stage), or not a deal at all. His answers are kept and shown to
// the deal reader next time, so it learns where things go.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { ensurePipeline, PIPELINES, type DealKind } from './deal-desk';

export type Verdict = 'right' | 'move' | 'not_deal';

export interface ReviewInput {
  verdict: Verdict;
  /** For "move": rent → Leasing, sale → Sales. */
  kind?: DealKind;
  /** For "move": a stage name from that pipeline. */
  stage?: string;
}

type Result = { ok: true } | { ok: false; error: string; status: number };

/** Pure: is this a valid answer? */
export function checkInput(x: unknown): ReviewInput | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  if (r.verdict === 'right' || r.verdict === 'not_deal') return { verdict: r.verdict };
  if (r.verdict !== 'move') return null;
  const kind = r.kind === 'rent' || r.kind === 'sale' ? r.kind : null;
  const stage = typeof r.stage === 'string' ? r.stage : null;
  if (!kind || !stage || !PIPELINES[kind].stages.includes(stage)) return null;
  return { verdict: 'move', kind, stage };
}

/** Pure: the status a stage means. */
export function statusFor(kind: DealKind, stage: string): 'open' | 'won' | 'lost' {
  const stages = PIPELINES[kind].stages;
  if (stage === stages[stages.length - 1]) return 'lost';
  if (stage === stages[stages.length - 2]) return 'won';
  return 'open';
}

export async function reviewDeal(db: SupabaseClient, accountId: string, dealId: string, input: ReviewInput, now = new Date()): Promise<Result> {
  const { data: deal } = await db.from('deals')
    .select('id, contact_id, title, pipeline:pipelines(name), stage:pipeline_stages(name)')
    .eq('account_id', accountId).eq('id', dealId).maybeSingle();
  if (!deal) return { ok: false, error: 'Deal not found', status: 404 };
  const before = `${(deal.pipeline as { name?: string } | null)?.name ?? '?'} · ${(deal.stage as { name?: string } | null)?.name ?? '?'}`;
  const contactId = deal.contact_id as string | null;
  let after = before;

  if (input.verdict === 'right') {
    await db.from('deals').update({ hermes_check: null, confirmed_at: now.toISOString() }).eq('id', dealId);
  } else if (input.verdict === 'not_deal') {
    after = 'not a deal';
    // Close its check card first: deleting the deal only clears the task's deal_id.
    await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('account_id', accountId).eq('deal_id', dealId).eq('status', 'open');
    await db.from('deals').delete().eq('id', dealId);
    if (contactId) await db.from('contacts').update({ not_a_deal: true }).eq('account_id', accountId).eq('id', contactId);
  } else {
    const { data: acct } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle();
    const pipe = acct?.owner_user_id ? await ensurePipeline(db, accountId, acct.owner_user_id as string, input.kind!) : null;
    if (!pipe) return { ok: false, error: 'Pipeline not found', status: 500 };
    const idx = PIPELINES[input.kind!].stages.indexOf(input.stage!);
    after = `${PIPELINES[input.kind!].name} · ${input.stage}`;
    await db.from('deals').update({
      pipeline_id: pipe.id, stage_id: pipe.stages[idx], status: statusFor(input.kind!, input.stage!),
      hermes_check: null, confirmed_at: now.toISOString(), updated_at: now.toISOString(),
    }).eq('id', dealId);
  }

  if (input.verdict !== 'not_deal') {
    await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('account_id', accountId).eq('deal_id', dealId).eq('status', 'open');
  }
  await db.from('deal_reviews').insert({
    account_id: accountId, contact_id: contactId, deal_id: input.verdict === 'not_deal' ? null : dealId,
    verdict: input.verdict === 'move' && after === before ? 'right' : input.verdict, before, after, title: deal.title,
  });
  return { ok: true };
}

/** Pure: his recent corrections, as lines for the deal reader. */
export function correctionLines(rows: Array<{ verdict: string; before: string | null; after: string | null; title: string | null; who: string | null }>): string[] {
  return rows
    .filter((r) => r.verdict !== 'right')
    .slice(0, 12)
    .map((r) => `- ${r.who ?? r.title ?? 'a chat'}: Hermes filed it as ${r.before}; Imran ${r.verdict === 'not_deal' ? 'said it is NOT a deal' : `moved it to ${r.after}`}.`);
}

export async function loadCorrections(db: SupabaseClient, accountId: string): Promise<string[]> {
  const { data } = await db.from('deal_reviews').select('verdict, before, after, title, contact:contacts(name)')
    .eq('account_id', accountId).neq('verdict', 'right').order('created_at', { ascending: false }).limit(12);
  return correctionLines((data ?? []).map((r) => ({
    verdict: r.verdict as string, before: r.before as string | null, after: r.after as string | null, title: r.title as string | null,
    who: (r.contact as { name?: string | null } | null)?.name ?? null,
  })));
}
