// Phone numbers are matched on their last 9 digits, so +971 50…, 00971 50… and 050… are the same person.
import type { SupabaseClient } from '@supabase/supabase-js';
import { dealCommission, ruleOf } from '@/lib/commission';

export function phone9(raw: string | null | undefined): string | null {
  const d = (raw ?? '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : null;
}

export async function findContactByPhone9(db: SupabaseClient, accountId: string, raw: string) {
  const p9 = phone9(raw);
  if (!p9) return null;
  const { data: rows } = await db.from('contacts')
    .select('id, name, phone, email, contact_type, salesforce_enquiry_id, lead_info, temperature, created_at, updated_at')
    .eq('account_id', accountId).like('phone_normalized', `%${p9}`).order('updated_at', { ascending: false }).limit(5);
  const ct = (rows ?? []).find((r) => phone9(r.phone as string) === p9);
  if (!ct) return null;
  const [{ data: deals }, { data: chat }] = await Promise.all([
    db.from('deals').select('id, title, value, commission_override, unit_label, next_action, salesforce_enquiry_id, paid_at, amount_received, status, stage:pipeline_stages(name), pipeline:pipelines(name, commission_pct, commission_min)')
      .eq('account_id', accountId).eq('contact_id', ct.id).order('updated_at', { ascending: false }),
    db.from('conversations').select('id, last_message_text, last_message_at, last_inbound_at, last_reply_at')
      .eq('account_id', accountId).eq('contact_id', ct.id).order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle(),
  ]);
  return {
    id: ct.id, name: ct.name, phone: ct.phone, phone9: p9, email: ct.email, contact_type: ct.contact_type,
    salesforce_enquiry_id: ct.salesforce_enquiry_id ?? null, temperature: ct.temperature ?? null,
    wants: (ct.lead_info as { enquired_about?: string } | null)?.enquired_about ?? null,
    conversation: chat ? { id: chat.id, last_msg_text: chat.last_message_text, last_msg_at: chat.last_message_at,
      last_msg_from: (Date.parse(chat.last_inbound_at ?? '') || 0) >= (Date.parse(chat.last_reply_at ?? '') || 0) && chat.last_inbound_at ? 'them' : 'me' } : null,
    deals: (deals ?? []).map((d) => {
      const pipe = d.pipeline as unknown as { name: string; commission_pct: number | null; commission_min: number | null } | null;
      return {
        id: d.id, title: d.title, pipeline: pipe?.name ?? null, stage: (d.stage as unknown as { name: string } | null)?.name ?? null,
        status: d.status, value: d.value, unit: d.unit_label, next_action: d.next_action,
        est_commission: Math.round(dealCommission(d.value, ruleOf(pipe), d.commission_override)),
        salesforce_enquiry_id: d.salesforce_enquiry_id, amount_received: d.amount_received, paid_at: d.paid_at,
      };
    }),
    created_at: ct.created_at, updated_at: ct.updated_at,
  };
}
