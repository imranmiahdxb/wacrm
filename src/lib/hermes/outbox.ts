// ============================================================
// Where Hermes' words go. In read-only mode (the default) nothing is
// sent to WhatsApp: replies become drafts on the Send list, and notes
// meant for Imran go to his Today feed in the CRM. With sending on,
// they go out as before.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { isReadOnly } from '@/lib/whatsapp/read-only';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { logActivity } from './tasks';

/** A note for Imran: his WhatsApp chat when sending is on, the Today feed otherwise. */
export async function noteToOperator(
  db: SupabaseClient,
  accountId: string,
  operatorConversationId: string | null,
  text: string,
  kind = 'note',
): Promise<void> {
  if (!isReadOnly() && operatorConversationId) {
    try {
      await sendMessageToConversation(db, accountId, { conversationId: operatorConversationId, messageType: 'text', contentText: text.slice(0, 4000) });
      return;
    } catch (err) {
      console.error('[hermes/outbox] operator message failed, keeping it as a note:', (err as Error).message);
    }
  }
  await logActivity(db, accountId, { actor: 'assistant', action: 'operator.note', payload: { kind, text: text.slice(0, 4000) } });
}

export interface ReplyDraft {
  contactId: string;
  label: string;
  draft: string;
  urgent: boolean;
  reason: string;
}

/**
 * Saves a reply as a draft for Imran to send himself. One open draft per
 * contact: a newer message replaces the older draft rather than stacking.
 */
export async function saveReplyDraft(db: SupabaseClient, accountId: string, d: ReplyDraft): Promise<string | null> {
  const { data: existing } = await db
    .from('tasks')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', d.contactId)
    .eq('type', 'whatsapp')
    .eq('source', 'assistant')
    .eq('status', 'open')
    .limit(1)
    .maybeSingle();
  const patch = {
    draft_message: d.draft.slice(0, 4000),
    reason: d.reason.slice(0, 500),
    priority: d.urgent ? 1 : 2,
    due_at: new Date().toISOString(),
    title: `Reply to ${d.label}`,
  };
  if (existing?.id) {
    await db.from('tasks').update(patch).eq('account_id', accountId).eq('id', existing.id);
    return existing.id as string;
  }
  const { data, error } = await db
    .from('tasks')
    .insert({ account_id: accountId, contact_id: d.contactId, type: 'whatsapp', source: 'assistant', ...patch })
    .select('id')
    .single();
  if (error) {
    console.error('[hermes/outbox] draft insert failed:', error.message);
    return null;
  }
  return data.id as string;
}
