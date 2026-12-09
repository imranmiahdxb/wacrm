// ============================================================
// Imran checks the deals Hermes files: right, moved (other pipeline
// or stage), or not a deal at all. His answers are kept and shown to
// the deal reader next time, so it learns where things go.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { ensurePipeline, INTAKE_STAGE, PIPELINES, type DealKind } from './deal-desk';
import { learnFromCorrection } from './know-how';
import { excerptOf } from './type-lessons';

export type Verdict = 'right' | 'move' | 'not_deal';

export interface ReviewInput {
  verdict: Verdict;
  /** For "move": rent → Leasing, sale → Sales. */
  kind?: DealKind;
  /** For "move": a stage name from that pipeline. */
  stage?: string;
  /** He corrected the value or the unit while checking. */
  value?: number;
  unit?: string;
  /** For "not_deal": who this person really is. */
  because?: NotDealBecause;
}

/** Why a chat isn't a deal: fixes the contact too, so Hermes doesn't file it again. */
export type NotDealBecause = 'agent' | 'personal' | 'advert' | 'other';
export const BECAUSE: NotDealBecause[] = ['agent', 'personal', 'advert', 'other'];

type Result = { ok: true } | { ok: false; error: string; status: number };

/** Pure: is this a valid answer? */
export function checkInput(x: unknown): ReviewInput | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  const value = typeof r.value === 'number' && Number.isFinite(r.value) && r.value >= 0 && r.value < 1e10 ? Math.round(r.value) : undefined;
  const unit = typeof r.unit === 'string' && r.unit.trim() ? r.unit.trim().slice(0, 80) : undefined;
  if (r.verdict === 'right') return { verdict: 'right', value, unit };
  if (r.verdict === 'not_deal') {
    const because = BECAUSE.includes(r.because as NotDealBecause) ? (r.because as NotDealBecause) : 'other';
    return { verdict: 'not_deal', because };
  }
  if (r.verdict !== 'move') return null;
  const kind = r.kind === 'rent' || r.kind === 'sale' ? r.kind : null;
  const stage = typeof r.stage === 'string' ? r.stage : null;
  if (!kind || !stage || !(PIPELINES[kind].stages.includes(stage) || stage === INTAKE_STAGE)) return null;
  return { verdict: 'move', kind, stage, value, unit };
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

  const facts: Record<string, unknown> = {
    ...(input.value !== undefined ? { value: input.value } : {}),
    ...(input.unit ? { unit_label: input.unit } : {}),
  };
  if (input.verdict === 'right') {
    await db.from('deals').update({ ...facts, hermes_check: null, confirmed_at: now.toISOString() }).eq('id', dealId);
  } else if (input.verdict === 'not_deal') {
    after = 'not a deal';
    // Close its check card first: deleting the deal only clears the task's deal_id.
    await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('account_id', accountId).eq('deal_id', dealId).eq('status', 'open');
    await db.from('deals').delete().eq('id', dealId);
    if (contactId) {
      const because = input.because ?? 'other';
      after = { agent: 'not a deal: an agent (sending or sourcing units)', personal: 'not a deal: personal', advert: 'not a deal: an advert or bot', other: 'not a deal' }[because];
      const who: Record<string, unknown> =
        because === 'agent' ? { contact_type: 'agent', type_source: 'imran', type_recheck: false }
        : because === 'personal' ? { contact_type: 'other', type_source: 'imran', type_recheck: false }
        : because === 'advert' ? { contact_type: 'other', type_source: 'imran', type_recheck: false, ignored: true, do_not_contact: true }
        : {};
      await db.from('contacts').update({ not_a_deal: true, ...who }).eq('account_id', accountId).eq('id', contactId);
      if (because === 'advert') {
        await db.from('tasks').update({ status: 'cancelled', completed_at: now.toISOString() }).eq('account_id', accountId).eq('contact_id', contactId).in('status', ['open', 'snoozed']);
      }
    }
  } else {
    const { data: acct } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle();
    const pipe = acct?.owner_user_id ? await ensurePipeline(db, accountId, acct.owner_user_id as string, input.kind!) : null;
    if (!pipe) return { ok: false, error: 'Pipeline not found', status: 500 };
    const idx = PIPELINES[input.kind!].stages.indexOf(input.stage!);
    const stageId = input.stage === INTAKE_STAGE ? pipe.intake : pipe.stages[idx];
    if (!stageId) return { ok: false, error: 'Stage not found', status: 500 };
    after = `${PIPELINES[input.kind!].name} · ${input.stage}`;
    await db.from('deals').update({
      ...facts,
      pipeline_id: pipe.id, stage_id: stageId, status: input.stage === INTAKE_STAGE ? 'open' : statusFor(input.kind!, input.stage!),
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
  if (input.verdict !== 'right' && after !== before && contactId) await learnFromDeal(db, accountId, contactId, String(deal.title ?? ''), before, after);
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

/** He corrected a deal: the AI writes a rule from it now. */
async function learnFromDeal(db: SupabaseClient, accountId: string, contactId: string, title: string, before: string, after: string): Promise<void> {
  const [{ data: st }, { data: conv }, { data: c }] = await Promise.all([
    db.from('assistant_settings').select('operator_name').eq('account_id', accountId).maybeSingle(),
    db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contactId).limit(1).maybeSingle(),
    db.from('contacts').select('name, contact_type').eq('id', contactId).maybeSingle(),
  ]);
  const op = (st?.operator_name as string | null) ?? 'Imran';
  let excerpt: string | null = null;
  if (conv) {
    const { data: rows } = await db.from('messages').select('sender_type, content_text').eq('conversation_id', conv.id).eq('content_type', 'text').order('created_at', { ascending: false }).limit(14);
    excerpt = excerptOf(((rows ?? []) as Array<{ sender_type: string; content_text: string | null }>).reverse(), op);
  }
  const who = c?.contact_type ? ` (this person is a ${c.contact_type})` : '';
  await learnFromCorrection(db, accountId, op, { who: (c?.name as string | null) ?? null, wrong: `deal "${title}" filed at ${before}${who}`, right: after === 'not a deal' ? 'this chat is NOT a deal' : `it belongs at ${after}`, excerpt });
}
