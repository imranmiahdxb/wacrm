// ============================================================
// Know-how: what Hermes knows about who's who and how Imran works,
// given to every part that reads a chat (the sorter and the deal reader).
//  - Built-in rules from his corrections so far.
//  - His own rules (Settings > How you work), which always win.
//  - Rules learnt from each correction: when he fixes a type or a deal,
//    the AI writes one general rule from it straight away, so the next
//    chat like it is read right (not after a weekly relearn).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';

export const MAX_LEARNT = 40;

/** Built in: who's who in his WhatsApp, from what he has corrected so far. */
export function builtInRules(op: string): string[] {
  return [
    `A contact whose name carries a company ("Name | DAMAC Lagoons", "Name - White & Co", "... Real Estate", "... Properties") is an AGENT or a colleague, not a client.`,
    `When ${op} asks someone for a unit or stock he doesn't have ("do you have anything in...", "single row is a must", "send me profile"), that person is an agent supplying him: no client deal; it is sourcing for one of his own clients.`,
    `When someone asks ${op} for a unit for THEIR client, they are an agent bringing a co-broke lead: the client's needs are the lead.`,
    `A landlord/owner discussing offers on their unit is the OWNER side of the tenant's deal: offers they reject or accept are tenants' offers, never their own; they are never a "rival" lead.`,
    `An owner who wants to list, or a visit to their unit to list it, is a listing appointment, not a tenant viewing.`,
    `A rejected offer from a tenant who is still looking is not lost: they need another unit.`,
  ];
}

/** Pure: merge a new learnt rule in (newest first, no near-duplicates, capped). */
export function addRule(existing: string | null | undefined, rule: string): string {
  const clean = rule.replace(/\s+/g, ' ').replace(/^[-•*\d.\s]+/, '').trim().slice(0, 240);
  const lines = (existing ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (!clean) return lines.join('\n');
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').split(' ').filter((w) => w.length > 3).sort().join(' ');
  const k = key(clean);
  const kept = lines.filter((l) => key(l) !== k);
  return [clean, ...kept].slice(0, MAX_LEARNT).join('\n');
}

/** Pure: the prompt section. */
export function knowHowText(op: string, notes: string | null, learnt: string | null): string {
  const parts = [`WHO'S WHO AND HOW ${op.toUpperCase()} WORKS (apply these; his own rules win over everything):`, ...builtInRules(op).map((r) => `- ${r}`)];
  const l = (learnt ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
  if (l.length) parts.push(`Learnt from his corrections:`, ...l.map((r) => `- ${r}`));
  if (notes?.trim()) parts.push(`His own rules:`, notes.trim());
  return `\n\n${parts.join('\n')}`;
}

export async function knowHowSection(db: SupabaseClient, accountId: string, op: string): Promise<string> {
  const { data } = await db.from('assistant_settings').select('playbook_notes, learned_rules').eq('account_id', accountId).maybeSingle();
  return knowHowText(op, (data?.playbook_notes as string | null) ?? null, (data?.learned_rules as string | null) ?? null);
}

/** Pure: true when a contact name carries a company (an agent's or colleague's signature). */
export function agentSignature(name: string | null | undefined): boolean {
  if (!name) return false;
  if (/\b(real estate|realty|properties|property consultants?|brokerage|brokers?)\b/i.test(name)) return true;
  return /\s[|\-–—]\s*\S/.test(name) && /[|\-–—]\s*.*(&\s?co\b|\b(estates?|homes|group|damac|emaar|nakheel|sobha|meraas|ellington|binghatti|azizi|lagoons)\b)/i.test(name);
}

export function buildLearnPrompt(op: string): string {
  return `${op} is a Dubai real estate broker. His CRM's AI read a WhatsApp chat wrong and he corrected it. Write ONE general rule (one sentence, max 35 words) that would make the AI read chats like this right next time. It must be general (about the pattern, not this person's name), concrete (what in the chat shows it), and true to his correction. Return only the rule.`;
}

/** He corrected Hermes: turn it into a rule now. Best effort, never throws. */
export async function learnFromCorrection(
  db: SupabaseClient, accountId: string, op: string,
  c: { who: string | null; wrong: string; right: string; excerpt: string | null },
): Promise<void> {
  try {
    const config = await loadAiConfig(db, accountId, { requireActive: false });
    if (!config) return;
    const r = await generateReply({
      config, systemPrompt: buildLearnPrompt(op),
      messages: [{ role: 'user', content: `AI said: ${c.wrong}\n${op} corrected it to: ${c.right}\n\nCHAT EXCERPT:\n${(c.excerpt ?? '(none)').slice(0, 1500)}` }],
    });
    const rule = r.text.trim().split('\n')[0];
    if (!rule) return;
    const { data } = await db.from('assistant_settings').select('learned_rules').eq('account_id', accountId).maybeSingle();
    await db.from('assistant_settings').update({ learned_rules: addRule((data?.learned_rules as string | null) ?? null, rule) }).eq('account_id', accountId);
  } catch (err) {
    console.error('[hermes/know-how] learn failed:', (err as Error).message);
  }
}
