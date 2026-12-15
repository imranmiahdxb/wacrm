// The side panel behind a Money Board card: last 20 messages, Hermes's draft, open jobs and promises.
import type { SupabaseClient } from '@supabase/supabase-js';
import { dubaiIso } from '@/lib/hermes/board';

export interface CardDetail {
  contact: { id: string; name: string | null; phone: string | null; contact_type: string | null; salesforce_enquiry_id: string | null };
  conversation_id: string | null;
  messages: Array<{ from: 'them' | 'me'; text: string | null; type: string; at: string | null }>;
  draft: { task_id: string; text: string } | null;
  jobs: Array<{ id: string; title: string; due_at: string | null; promise: boolean }>;
}

export async function loadCardDetail(db: SupabaseClient, accountId: string, contactId: string): Promise<CardDetail | null> {
  const [{ data: ct }, { data: chats }, { data: tasks }] = await Promise.all([
    db.from('contacts').select('id, name, phone, contact_type, salesforce_enquiry_id').eq('account_id', accountId).eq('id', contactId).maybeSingle(),
    db.from('conversations').select('id, last_message_at').eq('account_id', accountId).eq('contact_id', contactId).order('last_message_at', { ascending: false, nullsFirst: false }),
    db.from('tasks').select('id, title, due_at, plan_key, draft_message, created_at').eq('account_id', accountId).eq('contact_id', contactId)
      .eq('status', 'open').order('due_at', { ascending: true, nullsFirst: false }).limit(50),
  ]);
  if (!ct) return null;
  const ids = (chats ?? []).map((c) => c.id as string);
  const { data: msgs } = ids.length
    ? await db.from('messages').select('sender_type, content_text, content_type, created_at').in('conversation_id', ids)
        .order('created_at', { ascending: false }).limit(20)
    : { data: [] };
  const open = (tasks ?? []) as Array<{ id: string; title: string; due_at: string | null; plan_key: string | null; draft_message: string | null; created_at: string }>;
  const withDraft = open.filter((t) => t.draft_message).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return {
    contact: { id: ct.id, name: ct.name, phone: ct.phone, contact_type: ct.contact_type, salesforce_enquiry_id: ct.salesforce_enquiry_id },
    conversation_id: ids[0] ?? null,
    messages: ((msgs ?? []) as Array<{ sender_type: string; content_text: string | null; content_type: string; created_at: string }>).reverse().map((m) => ({
      from: m.sender_type === 'customer' ? 'them' : 'me', text: m.content_text, type: m.content_type, at: dubaiIso(m.created_at),
    })),
    draft: withDraft ? { task_id: withDraft.id, text: withDraft.draft_message! } : null,
    jobs: open.map((t) => ({ id: t.id, title: t.title, due_at: dubaiIso(t.due_at), promise: (t.plan_key ?? '').startsWith('promise|') })),
  };
}
