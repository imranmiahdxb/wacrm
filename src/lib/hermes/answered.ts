// ============================================================
// When Imran answers someone himself, the questions and chases about
// them are done. Shared by the phone path (linked-ingest) and messages
// he types in the CRM (reply-outbox).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * He answered this person himself (from his phone or the CRM): their reply draft, any
 * "Reply to … / needs you" question, and any chase or follow-up that's due by now are done.
 * "Who is …?" questions and follow-ups booked for later stay open.
 */
export async function closeAnsweredTasks(db: SupabaseClient, accountId: string, contactId: string, at: string): Promise<void> {
  const done = { status: 'done', completed_at: at, sent_by_hand_at: at };
  const base = () => db.from('tasks').update(done).eq('account_id', accountId).eq('contact_id', contactId).eq('status', 'open');
  const dueBy = new Date(Date.parse(at) + 12 * 3600_000).toISOString();
  await Promise.all([
    base().eq('type', 'whatsapp').eq('source', 'assistant'),
    base().eq('type', 'approval').like('title', 'Reply to%').lte('created_at', at),
    base().in('type', ['chase', 'callback']).lte('due_at', dueBy),
  ]);
}
