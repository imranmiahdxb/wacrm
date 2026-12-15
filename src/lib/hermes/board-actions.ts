// ============================================================
// Money Board moves: drag a card, mark it paid, clear a reply, link Salesforce.
// Used by the board screen and by Hercules's /api/v1 endpoints alike.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { PIPELINES, ensurePipeline, ownerOf, afterDealChange, type DealKind } from '@/lib/hermes/deal-desk';
import type { BoardColumn } from '@/lib/hermes/board';

export class BoardError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** The stage a column drops a deal into, per pipeline. */
export function stageForColumn(kind: DealKind, column: BoardColumn): string | null {
  if (column === 'viewing') return 'Viewing';
  if (column === 'offer') return 'Offer';
  if (column === 'agreed') return kind === 'sale' ? PIPELINES.sale.stages[3] : 'Agreed';
  return null;
}

export function kindOfPipeline(name: string | null | undefined): DealKind {
  return name === PIPELINES.sale.name ? 'sale' : 'rent';
}

/** Off Reply Now until they write again (he answered by call, in person, or it needs nothing). */
export async function clearReply(db: SupabaseClient, accountId: string, contactId: string, now = new Date()): Promise<void> {
  await db.from('conversations').update({ reply_cleared_at: now.toISOString() }).eq('account_id', accountId).eq('contact_id', contactId);
}

async function stageId(db: SupabaseClient, pipelineId: string, name: string): Promise<string> {
  const { data } = await db.from('pipeline_stages').select('id').eq('pipeline_id', pipelineId).eq('name', name).maybeSingle();
  if (!data) throw new BoardError(`Stage "${name}" not found`, 404);
  return data.id as string;
}

/**
 * Move a card. `cardId` is a deal id, or `c:<contactId>` for a lead with no deal yet
 * (one is opened for them, in Sales if they're a buyer or investor, else Leasing).
 * Dragging out of Reply Now also clears the reply.
 */
export async function moveCard(
  db: SupabaseClient, accountId: string,
  r: { cardId: string; to: BoardColumn; from?: BoardColumn | null; amount?: number | null; paidAt?: string | null },
  now = new Date(),
): Promise<{ deal_id: string }> {
  if (r.to === 'reply_now') throw new BoardError('Reply Now fills itself from WhatsApp');
  if (r.to === 'paid') {
    if (r.cardId.startsWith('c:')) throw new BoardError('Open a deal first: drag it to a stage, then mark it paid');
    if (!(Number(r.amount) > 0)) throw new BoardError('Say how much was received');
    await markPaid(db, accountId, r.cardId, Number(r.amount), r.paidAt ?? null, now);
    return { deal_id: r.cardId };
  }

  let dealId = r.cardId;
  let contactId: string | null = null;
  if (r.cardId.startsWith('c:')) {
    contactId = r.cardId.slice(2);
    const { data: ct } = await db.from('contacts').select('id, name, phone, contact_type').eq('account_id', accountId).eq('id', contactId).maybeSingle();
    if (!ct) throw new BoardError('Contact not found', 404);
    const kind: DealKind = ct.contact_type === 'buyer' || ct.contact_type === 'investor' ? 'sale' : 'rent';
    const acct = await ownerOf(db, accountId);
    if (!acct) throw new BoardError('Account not found', 404);
    const pipe = await ensurePipeline(db, accountId, acct.owner, kind);
    if (!pipe) throw new BoardError('Pipeline not found', 404);
    const { data: chat } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contactId)
      .order('last_message_at', { ascending: false }).limit(1).maybeSingle();
    const { data: made, error } = await db.from('deals').insert({
      account_id: accountId, user_id: acct.owner, pipeline_id: pipe.id, stage_id: await stageId(db, pipe.id, stageForColumn(kind, r.to)!),
      contact_id: contactId, conversation_id: chat?.id ?? null, title: (ct.name || ct.phone || 'Deal') as string, value: 0,
      currency: acct.currency, status: 'open', notes: 'Opened from the Money Board.',
    }).select('id').single();
    if (error || !made) throw new BoardError('Could not open the deal', 500);
    dealId = made.id as string;
  } else {
    const { data: d } = await db.from('deals').select('id, contact_id, pipeline_id, pipeline:pipelines(name)').eq('account_id', accountId).eq('id', dealId).maybeSingle();
    if (!d) throw new BoardError('Deal not found', 404);
    contactId = d.contact_id as string | null;
    const kind = kindOfPipeline((d.pipeline as unknown as { name?: string } | null)?.name);
    const { error } = await db.from('deals').update({
      stage_id: await stageId(db, d.pipeline_id as string, stageForColumn(kind, r.to)!),
      status: 'open', paid_at: null, amount_received: null,
    }).eq('id', dealId);
    if (error) throw new BoardError('Could not move the deal', 500);
  }
  if (r.from === 'reply_now' && contactId) await clearReply(db, accountId, contactId, now);
  await afterDealChange(db, accountId, dealId);
  return { deal_id: dealId };
}

/** Money in: the card moves to Paid and the cash total goes up. */
export async function markPaid(db: SupabaseClient, accountId: string, dealId: string, amount: number, paidAt: string | null, now = new Date()): Promise<void> {
  if (!(amount > 0) || amount > 10_000_000) throw new BoardError('Amount received must be a positive number');
  const at = paidAt ? new Date(paidAt.length === 10 ? `${paidAt}T12:00:00+04:00` : paidAt) : now;
  if (!Number.isFinite(at.getTime())) throw new BoardError('Date must be YYYY-MM-DD or an ISO time');
  const { data, error } = await db.from('deals').update({ amount_received: amount, paid_at: at.toISOString(), status: 'won' })
    .eq('account_id', accountId).eq('id', dealId).select('id').maybeSingle();
  if (error) throw new BoardError('Could not save the payment', 500);
  if (!data) throw new BoardError('Deal not found', 404);
}

/** Salesforce Enquiry IDs look like E-734548. */
export function cleanEnquiryId(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().toUpperCase();
  if (!/^E-?\d{3,10}$/.test(s)) throw new BoardError('Salesforce Enquiry ID should look like E-734548');
  return s.startsWith('E-') ? s : `E-${s.slice(1)}`;
}

export interface DealPatch {
  stage?: string;
  est_commission?: number | null;
  next_action?: string | null;
  salesforce_enquiry_id?: string | null;
}

/**
 * PATCH a deal from Hercules. `stage` is a board column (viewing / offer / agreed)
 * or a stage name in the deal's pipeline ("Contract & Ejari"). `est_commission`
 * sets the deal's commission override (null goes back to the pipeline rule).
 * Same body twice = same result.
 */
export async function patchDeal(db: SupabaseClient, accountId: string, dealId: string, b: DealPatch): Promise<void> {
  const { data: d } = await db.from('deals').select('id, pipeline_id').eq('account_id', accountId).eq('id', dealId).maybeSingle();
  if (!d) throw new BoardError('Deal not found', 404);
  const upd: Record<string, unknown> = {};
  if ('est_commission' in b) {
    if (b.est_commission !== null && !(Number(b.est_commission) >= 0)) throw new BoardError('est_commission must be a number (AED) or null');
    upd.commission_override = b.est_commission === null ? null : Number(b.est_commission);
  }
  if ('next_action' in b) {
    if (b.next_action !== null && typeof b.next_action !== 'string') throw new BoardError('next_action must be text or null');
    upd.next_action = b.next_action ? b.next_action.trim().slice(0, 300) || null : null;
  }
  if ('salesforce_enquiry_id' in b) upd.salesforce_enquiry_id = cleanEnquiryId(b.salesforce_enquiry_id);
  if (b.stage !== undefined) {
    const s = String(b.stage).trim();
    if (s === 'paid') throw new BoardError('Use POST /api/v1/deals/{id}/paid to mark it paid');
    if (s === 'reply_now') throw new BoardError('Reply Now fills itself from WhatsApp');
    if (['viewing', 'offer', 'agreed'].includes(s)) {
      await moveCard(db, accountId, { cardId: dealId, to: s as BoardColumn });
    } else {
      const { data: st } = await db.from('pipeline_stages').select('id, name').eq('pipeline_id', d.pipeline_id).ilike('name', s).maybeSingle();
      if (!st) throw new BoardError(`Unknown stage "${s}". Use viewing, offer, agreed, or a stage name from the deal's pipeline`);
      upd.stage_id = st.id;
      upd.status = st.name === 'Lost' ? 'lost' : 'open';
    }
  }
  if (Object.keys(upd).length) {
    const { error } = await db.from('deals').update(upd).eq('id', dealId);
    if (error) throw new BoardError('Could not update the deal', 500);
    if (upd.stage_id) await afterDealChange(db, accountId, dealId);
  }
}
