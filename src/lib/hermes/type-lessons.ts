// ============================================================
// Learning who people are from Imran's own labels. Every time he
// marks a chat (Owner / Tenant / Buyer / Investor / Agent / Personal),
// a short excerpt of that chat is kept with his label. The sorter is
// shown these as examples, so it picks up his patterns (how his team's
// agents write, what a POA or a friend looks like). Every few new
// labels, chats the AI typed itself are re-checked with what it learnt.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { learnFromCorrection } from './know-how';

export const RECHECK_EVERY = 1;
const PER_LABEL = 3;
const MAX_EXAMPLES = 14;
const LABEL: Record<string, string> = { owner: 'owner', tenant: 'tenant', buyer: 'buyer', investor: 'investor', agent: 'agent', other: 'personal' };

export interface Lesson { label: string; ai_guess: string | null; excerpt: string; who: string | null }

/** Pure: a short excerpt of the chat, oldest first, Them / Imran. */
export function excerptOf(rows: Array<{ sender_type: string; content_text: string | null }>, operatorName: string, max = 700): string {
  const lines = rows
    .filter((r) => r.content_text && r.content_text.trim())
    .map((r) => `${r.sender_type === 'customer' ? 'Them' : operatorName}: ${r.content_text!.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
  let out = '';
  for (const l of lines) {
    if ((out + l).length > max) break;
    out += (out ? '\n' : '') + l;
  }
  return out;
}

/** Pure: the examples to show, his corrections of the AI first, a few per label. */
export function pickLessons(all: Lesson[]): Lesson[] {
  const sorted = [...all].sort((a, b) => Number(Boolean(b.ai_guess && b.ai_guess !== b.label)) - Number(Boolean(a.ai_guess && a.ai_guess !== a.label)));
  const per = new Map<string, number>();
  const out: Lesson[] = [];
  for (const l of sorted) {
    const n = per.get(l.label) ?? 0;
    if (n >= PER_LABEL) continue;
    per.set(l.label, n + 1);
    out.push(l);
    if (out.length >= MAX_EXAMPLES) break;
  }
  return out;
}

/** Pure: the examples, as a prompt section. */
export function lessonsSection(lessons: Lesson[], operatorName: string): string {
  if (!lessons.length) return '';
  const blocks = lessons.map((l) => {
    const fix = l.ai_guess && l.ai_guess !== l.label ? ` (you had guessed ${LABEL[l.ai_guess] ?? l.ai_guess}: wrong)` : '';
    return `[${operatorName} labelled this: ${LABEL[l.label] ?? l.label}${fix}]\n${l.excerpt}`;
  });
  return `\n\nHOW ${operatorName.toUpperCase()} LABELS HIS CHATS. Learn his patterns from these real examples (wording, who sends units, how agents and personal contacts write) and apply them:\n\n${blocks.join('\n\n')}`;
}

export async function loadLessons(db: SupabaseClient, accountId: string): Promise<Lesson[]> {
  const { data } = await db.from('type_lessons').select('label, ai_guess, excerpt, contact:contacts(name)')
    .eq('account_id', accountId).order('created_at', { ascending: false }).limit(60);
  return pickLessons((data ?? []).map((r) => ({
    label: r.label as string, ai_guess: (r.ai_guess as string | null) ?? null, excerpt: r.excerpt as string,
    who: (r.contact as { name?: string | null } | null)?.name ?? null,
  })));
}

/** He labelled someone: keep the lesson, and every few labels ask for AI-typed chats to be re-checked. */
export async function recordLesson(
  db: SupabaseClient, accountId: string, contactId: string, label: string, aiGuess: string | null, operatorName: string,
): Promise<void> {
  const { data: conv } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contactId).limit(1).maybeSingle();
  if (!conv) return;
  const { data: rows } = await db.from('messages').select('sender_type, content_text').eq('conversation_id', conv.id)
    .eq('content_type', 'text').order('created_at', { ascending: false }).limit(14);
  const excerpt = excerptOf(((rows ?? []) as Array<{ sender_type: string; content_text: string | null }>).reverse(), operatorName);
  if (!excerpt) return;
  await db.from('type_lessons').upsert(
    { account_id: accountId, contact_id: contactId, label, ai_guess: aiGuess, excerpt, created_at: new Date().toISOString() },
    { onConflict: 'contact_id' },
  );
  // The AI had it wrong: write the rule from it now, not at the next relearn.
  if (aiGuess && aiGuess !== label) {
    const { data: c } = await db.from('contacts').select('name').eq('id', contactId).maybeSingle();
    await learnFromCorrection(db, accountId, operatorName, { who: (c?.name as string | null) ?? null, wrong: `this person is a ${LABEL[aiGuess] ?? aiGuess}`, right: `this person is a ${LABEL[label] ?? label}`, excerpt });
  }
  // Read the chat again with what it now knows (deals, viewings, sourcing).
  await db.from('contacts').update({ lead_check_needed: true }).eq('account_id', accountId).eq('id', contactId);
  const { data: s } = await db.from('assistant_settings').select('type_lessons_since_recheck').eq('account_id', accountId).maybeSingle();
  const since = ((s?.type_lessons_since_recheck as number | null) ?? 0) + 1;
  if (since >= RECHECK_EVERY) {
    await db.from('contacts').update({ type_recheck: true }).eq('account_id', accountId).eq('type_source', 'ai').lt('auto_sort_confidence', 0.9);
    await db.from('assistant_settings').update({ type_lessons_since_recheck: 0 }).eq('account_id', accountId);
  } else {
    await db.from('assistant_settings').update({ type_lessons_since_recheck: since }).eq('account_id', accountId);
  }
}
