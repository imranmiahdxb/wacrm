// ============================================================
// Assistant controls shared by the dashboard and Hermes Agent:
// cover mode, the sending switch, drafts, notes, the send list.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSettings } from '@/lib/hermes/assistant';
import { refreshClientSummary } from '@/lib/hermes/client-summary';
import { analyzeLead } from '@/lib/hermes/lead-intel';
import { handleCoverMessage } from '@/lib/hermes/cover';
import { buildSendList, type SendItem, type SendListRow } from '@/lib/hermes/send-list';
import { READER_ONLINE_MS } from '@/lib/hermes/reply-outbox';
import { endOfReplyDay } from '@/lib/hermes/cover-state';

export { endOfReplyDay };

export const SEND_LIST_SELECT =
  'id, account_id, type, source, title, reason, draft_message, priority, due_at, ' +
  'contact:contacts(id, name, phone, do_not_contact, referred_by, data_source), ' +
  'unit:units(building, unit_no, tenancy_end_date)';

export async function assistantStatus(db: SupabaseClient, accountId: string, now = new Date()) {
  const [{ data: s }, { data: waiting }] = await Promise.all([
    db.from('assistant_settings')
      .select('cover_until, cover_send_enabled, draft_replies, reply_hours_start, reply_hours_end, timezone, reader_seen_at, max_replies_hour, max_replies_day')
      .eq('account_id', accountId).maybeSingle(),
    db.from('reply_outbox')
      .select('id, kind, text, send_after, contact:contacts(name, phone)')
      .eq('account_id', accountId).eq('status', 'scheduled').order('send_after').limit(30),
  ]);
  const until = (s?.cover_until as string | null) ?? null;
  const seen = (s?.reader_seen_at as string | null) ?? null;
  return {
    cover_on: Boolean(until && Date.parse(until) > now.getTime()),
    cover_until: until,
    cover_can_send: s?.cover_send_enabled === true,
    draft_replies: s?.draft_replies !== false,
    reply_hours: `${String(s?.reply_hours_start ?? '08:30').slice(0, 5)}–${String(s?.reply_hours_end ?? '22:30').slice(0, 5)}`,
    timezone: (s?.timezone as string | undefined) ?? 'Asia/Dubai',
    reader_online: Boolean(seen && now.getTime() - Date.parse(seen) <= READER_ONLINE_MS),
    reader_seen_at: seen,
    waiting_to_send: waiting ?? [],
  };
}

export interface AssistantPatch {
  cover?: 'off' | 'today' | number; // number = minutes
  cover_can_send?: boolean;
  draft_replies?: boolean;
  cancel_waiting?: boolean;
}

export async function updateAssistant(db: SupabaseClient, accountId: string, p: AssistantPatch, now = new Date()) {
  const patch: Record<string, unknown> = {};
  if (p.cover !== undefined) {
    if (p.cover === 'off') {
      patch.cover_until = null;
      patch.cover_started_at = null;
    } else {
      const settings = await loadSettings(db, accountId);
      const { data: hours } = await db.from('assistant_settings').select('reply_hours_end').eq('account_id', accountId).maybeSingle();
      const until = p.cover === 'today'
        ? endOfReplyDay(settings.timezone, String(hours?.reply_hours_end ?? '22:30').slice(0, 5), now)
        : new Date(now.getTime() + Math.min(Math.max(p.cover, 15), 24 * 60) * 60_000);
      patch.cover_until = until.toISOString();
      patch.cover_started_at = now.toISOString();
    }
  }
  if (p.cover_can_send !== undefined) patch.cover_send_enabled = p.cover_can_send;
  if (p.draft_replies !== undefined) patch.draft_replies = p.draft_replies;
  if (Object.keys(patch).length) {
    const { error } = await db.from('assistant_settings').upsert({ account_id: accountId, ...patch }, { onConflict: 'account_id' });
    if (error) throw new Error('Could not save assistant settings');
  }
  if (p.cancel_waiting) {
    await db.from('reply_outbox').update({ status: 'cancelled', error: 'cancelled by Hermes' })
      .eq('account_id', accountId).eq('status', 'scheduled').eq('kind', 'cover');
  }
  return assistantStatus(db, accountId, now);
}

export async function loadSendList(db: SupabaseClient, accountId: string, now = new Date()) {
  const [{ data }, { data: s }] = await Promise.all([
    db.from('tasks').select(SEND_LIST_SELECT)
      .eq('account_id', accountId).eq('status', 'open')
      .in('type', ['whatsapp', 'chase', 'call', 'approval'])
      .lte('due_at', new Date(now.getTime() + 86400_000).toISOString())
      .order('priority', { ascending: true }).order('due_at', { ascending: true }).limit(300),
    db.from('assistant_settings').select('operator_name').eq('account_id', accountId).maybeSingle(),
  ]);
  const list = buildSendList((data ?? []) as unknown as SendListRow[], now, (s?.operator_name as string | undefined) ?? 'Imran');
  // Hermes doesn't need the wa.me links.
  const strip = (items: SendItem[]) =>
    items.map(({ taskId, contactId, name, phone, why, draft, whoIs }) => ({
      task_id: taskId, contact_id: contactId, name, phone, why, draft, who_is_question: whoIs,
    }));
  return {
    needs_you: strip(list.needsYou),
    replies: strip(list.replies),
    followups: strip(list.followups),
    prospecting: strip(list.prospecting),
  };
}

async function latestConversation(db: SupabaseClient, accountId: string, contactId: string) {
  const { data } = await db
    .from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contactId)
    .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** Rewrite a client's AI notes now. null = no chat, or no AI key. */
type Failed = { ok: false; error: string; status: number };

export async function refreshNotes(db: SupabaseClient, accountId: string, contactId: string): Promise<Failed | { ok: true; summary: string }> {
  const convId = await latestConversation(db, accountId, contactId);
  if (!convId) return { ok: false, error: 'No conversation with this client yet', status: 404 };
  const settings = await loadSettings(db, accountId);
  const summary = await refreshClientSummary(db, accountId, contactId, convId, {
    operatorName: settings.operator_name, timezone: settings.timezone, force: true,
  });
  await analyzeLead(db, accountId, contactId, convId, { operatorName: settings.operator_name, timezone: settings.timezone });
  if (!summary) return { ok: false, error: 'Could not write notes (is the AI key set?)', status: 502 };
  return { ok: true, summary };
}

/** Write the reply draft again from the whole chat. Drafts only: nothing is sent. */
export async function redraftReply(db: SupabaseClient, accountId: string, contactId: string): Promise<Failed | { ok: true; task_id: string | null; draft: string | null }> {
  const convId = await latestConversation(db, accountId, contactId);
  if (!convId) return { ok: false, error: 'No conversation with this client yet', status: 404 };
  const { data: last } = await db
    .from('messages').select('content_text').eq('conversation_id', convId).eq('sender_type', 'customer')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!last?.content_text) return { ok: false, error: 'Nothing from them to reply to', status: 400 };
  const settings = await loadSettings(db, accountId);
  await refreshClientSummary(db, accountId, contactId, convId, {
    operatorName: settings.operator_name, timezone: settings.timezone, force: true,
  });
  await handleCoverMessage(db, accountId, settings, convId, contactId, last.content_text as string, { pipelineOnly: false, draftOnly: true });
  const { data: draft } = await db
    .from('tasks').select('id, draft_message').eq('account_id', accountId).eq('contact_id', contactId)
    .eq('type', 'whatsapp').eq('source', 'assistant').eq('status', 'open').limit(1).maybeSingle();
  return { ok: true, task_id: (draft?.id as string | undefined) ?? null, draft: (draft?.draft_message as string | undefined) ?? null };
}
