// ============================================================
// Sorting Imran's past replies by who they were written to:
// client (owners, tenants, buyers, investors), colleague (agents, the
// office), personal (friends, family) or unclear. Known contacts are
// sorted by their type in SQL; the rest are read by the AI in batches.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';

export type Audience = 'client' | 'colleague' | 'personal' | 'unclear';
const AUDIENCES = new Set<Audience>(['client', 'colleague', 'personal', 'unclear']);
export const AUDIENCE_BATCH = 80;

/** Pure: the audience for a contact type (null when the type doesn't say). */
export function audienceOfType(type: string | null | undefined): Audience | null {
  if (type === 'owner' || type === 'tenant' || type === 'buyer' || type === 'investor') return 'client';
  if (type === 'agent') return 'colleague';
  if (type === 'other') return 'personal';
  return null;
}

export function buildAudiencePrompt(operatorName: string): string {
  return `${operatorName} is a Dubai real-estate broker. Each numbered item is one WhatsApp exchange: what the other person said, then ${operatorName}'s reply.
Label who ${operatorName} was talking to:
- "client": a landlord/owner, tenant, buyer, investor or their representative, about renting, buying, selling, viewings, offers, documents, payments, handover.
- "colleague": another agent, broker, his office, a developer or service provider (co-broking, listings, "what you got", deals between agents).
- "personal": friends or family, banter, plans, nothing about property business.
- "unclear": can't tell.
Banter, slang like "bro", "bashhh", swearing or jokes between agents is colleague or personal, never client.
Return ONLY a JSON array of labels in item order, e.g. ["client","colleague"].`;
}

/** Pure: parse the label array; null unless it has exactly n valid labels. */
export function parseAudiences(raw: string, n: number): Audience[] | null {
  const m = raw.match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[0]) as unknown[];
    if (arr.length !== n) return null;
    return arr.map((x) => (typeof x === 'string' && AUDIENCES.has(x as Audience) ? (x as Audience) : 'unclear'));
  } catch {
    return null;
  }
}

/** Sorts one batch of unsorted replies with the AI. Returns how many were sorted (0 = nothing left or no AI). */
export async function sortAudienceBatch(db: SupabaseClient, accountId: string, operatorName: string): Promise<number> {
  const { data: rows } = await db.from('style_examples').select('id, context, reply')
    .eq('account_id', accountId).is('audience', null).order('sent_at', { ascending: false, nullsFirst: false }).limit(AUDIENCE_BATCH);
  if (!rows?.length) return 0;
  const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  if (!config) return 0;
  const items = rows.map((r, i) => `${i + 1}. Them: ${(r.context ?? '(none)').slice(-240).replace(/\n/g, ' ')}\n   ${operatorName}: ${String(r.reply).slice(0, 240).replace(/\n/g, ' ')}`).join('\n');
  const res = await generateReply({ config, systemPrompt: buildAudiencePrompt(operatorName), messages: [{ role: 'user', content: items }] });
  const labels = parseAudiences(res.text, rows.length);
  if (!labels) return 0;
  const byLabel = new Map<Audience, string[]>();
  rows.forEach((r, i) => byLabel.set(labels[i], [...(byLabel.get(labels[i]) ?? []), r.id as string]));
  for (const [audience, ids] of byLabel) await db.from('style_examples').update({ audience }).in('id', ids);
  return rows.length;
}
