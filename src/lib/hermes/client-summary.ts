// ============================================================
// The AI note-taker: a running summary of each client, kept up to date
// as the chat moves, shown when Imran opens the client, and given to
// the reply drafter so it answers with the whole story in mind.
//
// It reads the conversation (up to the last 150 messages, with dates)
// plus its previous summary, and writes short sections: who they are,
// the property, what they want, price and terms, timeline, what's been
// agreed or promised, open questions, and the next step.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { playbookSection } from './playbook';

export const SUMMARY_MESSAGES = 150;
/** Refresh after this many new messages, or when it's this old and anything changed. */
export const REFRESH_AFTER_MESSAGES = 3;
export const REFRESH_AFTER_MS = 24 * 3600_000;

export function needsSummary(
  c: { ai_summary: string | null; ai_summary_at: string | null; ai_summary_messages: number | null },
  messagesNow: number,
  now = Date.now(),
): boolean {
  if (messagesNow === 0) return false;
  if (!c.ai_summary) return true;
  const newOnes = messagesNow - (c.ai_summary_messages ?? 0);
  if (newOnes >= REFRESH_AFTER_MESSAGES) return true;
  return newOnes > 0 && Boolean(c.ai_summary_at && now - Date.parse(c.ai_summary_at) > REFRESH_AFTER_MS);
}

export interface TranscriptRow {
  sender_type: string;
  content_text: string | null;
  created_at: string;
}

/** "6 Dec 14:05 Them: …" lines, oldest first, so dates and order are clear to the model. */
export function transcript(rows: TranscriptRow[], operatorName: string, timeZone: string): string {
  return rows
    .filter((r) => r.content_text && r.content_text.trim())
    .map((r) => {
      const when = new Date(r.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone });
      const who = r.sender_type === 'customer' ? 'Them' : operatorName;
      return `${when} ${who}: ${r.content_text!.trim().slice(0, 1500)}`;
    })
    .join('\n');
}

export function buildSummaryPrompt(operatorName: string, today: string): string {
  return `You keep the client notes for ${operatorName}, a Dubai real estate broker. Today is ${today}.
Read the WhatsApp conversation below (and the previous notes, if any) and write fresh notes he can read in 20 seconds before replying or calling.

Use these headings, each with one or two short lines. Leave out a heading if there is nothing for it:
Who: name, owner / tenant / buyer / investor / agent, anything about them that matters (e.g. lives abroad, has two units)
Property: building, unit, bedrooms, furnished or not
Wants: what they are after
Price & terms: asking or budget, cheques, commission if discussed
Timeline: dates and timing in their words, with the actual date where you can tell
Agreed / promised: what ${operatorName} or they said they would do
Open: questions of theirs still unanswered, and things ${operatorName} still needs from them
Next step: the single best next action

Rules: only what the conversation says; never guess numbers, names or dates. Write dates as e.g. "15 Mar 2027". No ID, passport or bank numbers. Plain text, no markdown symbols.`;
}

/** Refreshes one client's notes if they're out of date (or always, with force). Never throws. */
export async function refreshClientSummary(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  conversationId: string,
  opts: { operatorName: string; timezone: string; force?: boolean },
): Promise<string | null> {
  try {
    const [{ data: c }, { count }] = await Promise.all([
      db.from('contacts').select('ai_summary, ai_summary_at, ai_summary_messages').eq('account_id', accountId).eq('id', contactId).maybeSingle(),
      db.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId),
    ]);
    if (!c) return null;
    const messagesNow = count ?? 0;
    if (!opts.force && !needsSummary(c, messagesNow)) return c.ai_summary as string | null;

    const config = await loadAiConfig(db, accountId, { requireActive: false });
    if (!config) return (c.ai_summary as string | null) ?? null;
    const { data: rows } = await db
      .from('messages')
      .select('sender_type, content_text, created_at')
      .eq('conversation_id', conversationId)
      .eq('content_type', 'text')
      .order('created_at', { ascending: false })
      .limit(SUMMARY_MESSAGES);
    const text = transcript(((rows ?? []) as TranscriptRow[]).reverse(), opts.operatorName, opts.timezone);
    if (!text) return null;

    const today = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: opts.timezone });
    const result = await generateReply({
      config,
      systemPrompt: buildSummaryPrompt(opts.operatorName, today) + (await playbookSection(db, accountId, opts.operatorName).catch(() => '')),
      messages: [
        {
          role: 'user',
          content: `${c.ai_summary ? `PREVIOUS NOTES:\n${c.ai_summary}\n\n` : ''}CONVERSATION (oldest first):\n${text}`,
        },
      ],
    });
    const summary = result.text.trim().replace(/^```\w*\n?|```$/g, '').trim().slice(0, 3000);
    if (!summary) return (c.ai_summary as string | null) ?? null;
    await db
      .from('contacts')
      .update({ ai_summary: summary, ai_summary_at: new Date().toISOString(), ai_summary_messages: messagesNow })
      .eq('account_id', accountId)
      .eq('id', contactId);
    return summary;
  } catch (err) {
    console.error('[hermes/summary] failed:', (err as Error).message);
    return null;
  }
}
