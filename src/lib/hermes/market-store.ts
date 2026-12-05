// ============================================================
// Ingest broker-group posts: store, classify, match, alert.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import {
  buildMarketPrompt,
  formatAlert,
  matchListingToRequirements,
  matchRequirementToUnits,
  parseMarketExtraction,
  type ExtractedPost,
  type RequirementRow,
  type UnitForMatch,
} from './market';
import { logActivity, todayIn } from './tasks';

export interface IncomingGroupMessage {
  id: string;
  group_id: string;
  group_name?: string | null;
  sender_name?: string | null;
  sender_phone?: string | null;
  text: string;
  posted_at: string;
}

/** Posts too short to carry a deal or a requirement are skipped before any AI call. */
export function worthClassifying(text: string): boolean {
  const t = text.trim();
  if (t.length < 25) return false;
  return /\d|bed|br\b|studio|villa|apartment|apt|unit|rent|sale|sell|buy|budget|aed|k\b|m\b|tenant|investor/i.test(t);
}

/** How many more posts the AI may read in the current 24-hour window. */
export function remainingBudget(cap: number, readSoFar: number): number {
  return Math.max(0, Math.floor(cap) - readSoFar);
}

async function loadMatchData(db: SupabaseClient, accountId: string): Promise<{ reqs: RequirementRow[]; units: UnitForMatch[] }> {
  const [reqRes, unitRes] = await Promise.all([
    db
      .from('requirements')
      .select('id, kind, contact_id, buildings, communities, beds_min, beds_max, budget_max, move_by, notes, contacts(name, phone)')
      .eq('account_id', accountId)
      .eq('status', 'active')
      .not('contact_id', 'is', null)
      .limit(1000),
    db
      .from('units')
      .select('id, building, unit_no, community, beds, status, asking_rent, asking_price, current_rent, tenancy_end_date, contact_units(role, contacts(name, phone, sale_interest))')
      .eq('account_id', accountId)
      .limit(20000),
  ]);
  type ReqJoin = Omit<RequirementRow, 'label'> & { notes: string | null; contacts: { name: string | null; phone: string } | null };
  const reqs = ((reqRes.data ?? []) as unknown as ReqJoin[]).map((r) => ({
    ...r,
    label: r.contacts?.name ?? (r.contacts?.phone ? `+${r.contacts.phone}` : 'a client'),
  }));
  type UnitJoin = Omit<UnitForMatch, 'owner_label' | 'owner_sale_interest'> & {
    contact_units: Array<{ role: string; contacts: { name: string | null; phone: string; sale_interest: boolean } | null }>;
  };
  const units = ((unitRes.data ?? []) as unknown as UnitJoin[]).map((u) => {
    const owner = u.contact_units.find((l) => l.role === 'owner')?.contacts ?? null;
    return {
      id: u.id, building: u.building, unit_no: u.unit_no, community: u.community, beds: u.beds, status: u.status,
      asking_rent: u.asking_rent, asking_price: u.asking_price, current_rent: u.current_rent, tenancy_end_date: u.tenancy_end_date,
      owner_label: owner?.name ?? (owner?.phone ? `+${owner.phone}` : 'owner'),
      owner_sale_interest: Boolean(owner?.sale_interest),
    };
  });
  return { reqs, units };
}

export async function ingestGroupMessages(
  db: SupabaseClient,
  accountId: string,
  messages: IncomingGroupMessage[],
): Promise<{ stored: number; classified: number; alerts: number }> {
  const { data: settings } = await db
    .from('assistant_settings')
    .select('monitored_groups, timezone, operator_conversation_id, groups_daily_ai_cap')
    .eq('account_id', accountId)
    .maybeSingle();
  const allowed = new Set(((settings?.monitored_groups ?? []) as Array<{ id: string }>).map((g) => g.id));
  const timezone = settings?.timezone ?? 'Asia/Dubai';
  const today = todayIn(timezone);

  // Only groups Imran chose; nothing else is stored.
  const accepted = messages.filter((m) => allowed.has(m.group_id) && m.text?.trim() && m.id);
  if (accepted.length === 0) return { stored: 0, classified: 0, alerts: 0 };

  const { data: inserted, error } = await db
    .from('group_posts')
    .upsert(
      accepted.map((m) => ({
        account_id: accountId,
        source_msg_id: m.id,
        group_id: m.group_id,
        group_name: m.group_name ?? null,
        sender_name: m.sender_name ?? null,
        sender_phone: m.sender_phone ? m.sender_phone.replace(/\D/g, '') : null,
        text: m.text.slice(0, 4000),
        posted_at: m.posted_at,
      })),
      { onConflict: 'account_id,source_msg_id', ignoreDuplicates: true },
    )
    .select('id, text, group_name, sender_name, sender_phone');
  if (error) throw error;
  let fresh = (inserted ?? []).filter((p) => worthClassifying(p.text as string));

  // Daily AI budget: posts beyond the cap are kept but not read by the AI.
  const cap = settings?.groups_daily_ai_cap ?? 300;
  const startOfDay = new Date(Date.now() - 24 * 3600_000).toISOString();
  const { count: readToday } = await db
    .from('group_posts')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .not('kind', 'is', null)
    .gte('created_at', startOfDay);
  const remaining = remainingBudget(cap, readToday ?? 0);
  if (fresh.length > remaining) fresh = fresh.slice(0, remaining);

  const config = fresh.length ? await loadAiConfig(db, accountId, { requireActive: false }) : null;
  if (!config) return { stored: inserted?.length ?? 0, classified: 0, alerts: 0 };

  const { reqs, units } = await loadMatchData(db, accountId);
  let classified = 0;
  let alerts = 0;
  for (const p of fresh) {
    let post: ExtractedPost;
    try {
      const r = await generateReply({ config, systemPrompt: buildMarketPrompt(today), messages: [{ role: 'user', content: p.text as string }] });
      post = parseMarketExtraction(r.text);
    } catch (err) {
      console.error('[hermes/market] classify failed:', (err as Error).message);
      continue;
    }
    classified++;
    const reqMatches = matchListingToRequirements(post, reqs);
    const unitMatches = matchRequirementToUnits(post, units, today);

    if (post.kind === 'buyer_requirement' || post.kind === 'tenant_requirement') {
      // Keep brokers' requirements so later listings can be matched to them (co-broke).
      await db.from('requirements').insert({
        account_id: accountId,
        group_post_id: p.id,
        kind: post.kind === 'buyer_requirement' ? 'buy' : 'rent',
        buildings: post.buildings,
        communities: post.communities,
        beds_min: post.beds_min,
        beds_max: post.beds_max,
        budget_max: post.kind === 'buyer_requirement' ? post.price : post.annual_rent,
        move_by: post.move_by,
        notes: post.summary,
      });
    }

    const matches = [
      ...reqMatches.map((r) => ({ type: 'requirement', id: r.id, label: r.label })),
      ...unitMatches.map((u) => ({ type: 'unit', id: u.id, label: `${u.building} ${u.unit_no}` })),
    ];
    await db.from('group_posts').update({ kind: post.kind, extracted: post, matches }).eq('account_id', accountId).eq('id', p.id);

    const alert = formatAlert({
      post,
      groupName: p.group_name as string | null,
      senderName: p.sender_name as string | null,
      senderPhone: p.sender_phone as string | null,
      reqMatches,
      unitMatches,
    });
    if (alert && settings?.operator_conversation_id) {
      try {
        await sendMessageToConversation(db, accountId, { conversationId: settings.operator_conversation_id, messageType: 'text', contentText: alert });
        await db.from('group_posts').update({ alerted_at: new Date().toISOString() }).eq('account_id', accountId).eq('id', p.id);
        alerts++;
      } catch {
        // Outside WhatsApp's 24-hour window: it stays in the feed and the morning digest.
      }
    }
  }
  await logActivity(db, accountId, { actor: 'system', action: 'market.ingested', payload: { stored: inserted?.length ?? 0, classified, alerts }, result: 'ok' });
  return { stored: inserted?.length ?? 0, classified, alerts };
}
