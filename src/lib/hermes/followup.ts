// ============================================================
// Follow-up engine: nobody in the pipeline goes quiet unnoticed.
//
// A daily sweep finds conversations where Imran (or cover mode) spoke
// last and the client has been silent longer than their temperature
// allows (hot 2 days, warm 7, nurture 30, cold 90 by default). For each
// it creates ONE "chase" task with a drafted follow-up in Imran's style.
// Nothing is sent until Imran says "send" (or "send: <his own words>").
//
// WhatsApp only allows free text within 24 hours of the client's last
// message; after that, the follow-up goes out as the account's approved
// follow-up template.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { isReadOnly } from '@/lib/whatsapp/read-only';
import { DEFAULT_CALLBACK_RULES, type Temperature } from './callbacks';
import { loadContactBrief } from './brief';
import { pickExamples } from './style';
import { deAI, loadAllExamples, loadStyleProfile, styleSection, type StyleAudience, type StyleProfile } from './style-profile';
import { logActivity, todayIn } from './tasks';

const DAY = 24 * 3600_000;
export const SERVICE_WINDOW_MS = DAY;
export const MAX_CHASES_PER_SWEEP = 30;

export function silenceLimitDays(temperature: Temperature | null): number {
  return DEFAULT_CALLBACK_RULES.temperatureDays[temperature ?? 'warm'];
}

/** True when we spoke last and the client has been silent past their limit. */
export function needsChase(x: {
  lastMessageAt: string | null;
  lastInboundAt: string | null;
  temperature: Temperature | null;
  now: Date;
}): boolean {
  if (!x.lastMessageAt) return false;
  const last = Date.parse(x.lastMessageAt);
  const inbound = x.lastInboundAt ? Date.parse(x.lastInboundAt) : 0;
  if (inbound >= last) return false; // they spoke last: that's a reply to answer, not a chase
  return x.now.getTime() - last >= silenceLimitDays(x.temperature) * DAY;
}

export function withinServiceWindow(lastInboundAt: string | null, now: Date): boolean {
  return Boolean(lastInboundAt && now.getTime() - Date.parse(lastInboundAt) < SERVICE_WINDOW_MS);
}

export function firstName(name: string | null): string {
  const n = (name ?? '').trim().split(/\s+/)[0] ?? '';
  // Contact names are often "Dana 1601 St Regis": keep only a real-looking first name.
  return /^[A-Za-zÀ-ɏ'-]{2,}$/.test(n) ? n : 'there';
}

export function fallbackDraft(name: string | null): string {
  return `Hi ${firstName(name)}, hope you're well. Just following up, any update on your side? 🙏🏼`;
}

function draftPrompt(operatorName: string, today: string, brief: string, examples: Array<{ context: string | null; reply: string }>, style: StyleProfile | null, audience: StyleAudience = 'client'): string {
  return [
    `Write ONE short WhatsApp follow-up as ${operatorName}, a Dubai real-estate broker, to a client who has gone quiet. First person, in his own voice, one easy question. Today is ${today}.`,
    styleSection(operatorName, style, audience),
    '',
    'Make it specific to what you know about them (unit, timeline, last thing discussed). Never invent facts, prices or clients. No pressure, no commission or price talk.',
    'Return only the message text, nothing else.',
    '',
    'WHAT YOU KNOW:',
    brief,
    '',
    `HIS REAL FOLLOW-UPS AND SIMILAR MESSAGES (copy the voice, not the facts):`,
    ...examples.map((e) => `- ${e.reply.replace(/\n/g, ' ')}`),
  ].join('\n');
}

interface ConversationRow {
  id: string;
  contact_id: string;
  last_message_at: string | null;
  last_inbound_at: string | null;
  contact: { name: string | null; phone: string; temperature: Temperature | null; do_not_contact: boolean | null; contact_type: string | null; closed_reason: string | null } | null;
}

/** Runs the daily sweep for one account. Returns how many chases were created. */
export async function runFollowupSweep(db: SupabaseClient, accountId: string, operatorName: string, timezone: string, now = new Date()): Promise<number> {
  const { data, error } = await db
    .from('conversations')
    .select('id, contact_id, last_message_at, last_inbound_at, contact:contacts(name, phone, temperature, do_not_contact, contact_type, closed_reason)')
    .eq('account_id', accountId)
    .neq('status', 'closed')
    .not('last_message_at', 'is', null)
    .lt('last_message_at', new Date(now.getTime() - 2 * DAY).toISOString())
    .order('last_message_at', { ascending: false })
    .limit(500);
  if (error) throw error;

  const candidates = ((data ?? []) as unknown as ConversationRow[]).filter(
    (c) =>
      c.contact &&
      !c.contact.do_not_contact &&
      c.contact.contact_type !== 'other' &&
      !c.contact.closed_reason &&
      c.contact.temperature !== 'cold' &&
      needsChase({ lastMessageAt: c.last_message_at, lastInboundAt: c.last_inbound_at, temperature: c.contact.temperature, now }),
  );
  if (candidates.length === 0) return 0;

  // Skip anyone who already has an open task: they're not forgotten.
  const { data: openRows } = await db
    .from('tasks')
    .select('contact_id')
    .eq('account_id', accountId)
    .eq('status', 'open')
    .in('contact_id', candidates.map((c) => c.contact_id));
  const hasOpen = new Set((openRows ?? []).map((r) => r.contact_id as string));
  const todo = candidates.filter((c) => !hasOpen.has(c.contact_id)).slice(0, MAX_CHASES_PER_SWEEP);

  const config = await loadAiConfig(db, accountId, { requireActive: false });
  const [clientExamples, colleagueExamples, style] = await Promise.all([
    loadAllExamples(db, accountId, 'client'),
    loadAllExamples(db, accountId, 'colleague'),
    loadStyleProfile(db, accountId),
  ]);

  let created = 0;
  for (const c of todo) {
    const contact = c.contact!;
    let draft = fallbackDraft(contact.name);
    if (config) {
      try {
        const brief = await loadContactBrief(db, accountId, c.contact_id);
        const audience: StyleAudience = c.contact?.contact_type === 'agent' ? 'colleague' : 'client';
        const examples = pickExamples(
          audience === 'colleague' ? colleagueExamples : clientExamples,
          `follow up chase checking in any update still looking ${brief?.text ?? ''}`,
          15,
        );
        const r = await generateReply({
          config,
          systemPrompt: draftPrompt(operatorName, todayIn(timezone, now), brief?.text ?? 'No notes yet.', examples, style, audience),
          messages: [{ role: 'user', content: 'Write the follow-up now.' }],
        });
        if (r.text.trim()) draft = deAI(r.text.trim().replace(/^"|"$/g, '')).slice(0, 600);
      } catch (err) {
        console.error('[hermes/followup] draft failed:', (err as Error).message);
      }
    }
    const days = Math.floor((now.getTime() - Date.parse(c.last_message_at!)) / DAY);
    const { error: insErr } = await db.from('tasks').insert({
      account_id: accountId,
      contact_id: c.contact_id,
      type: 'chase',
      source: 'rule',
      priority: contact.temperature === 'hot' ? 1 : 2,
      title: `Chase ${contact.name ?? contact.phone}: silent ${days} days`,
      reason: `${contact.temperature ?? 'warm'} lead, no reply since ${c.last_message_at!.slice(0, 10)}`,
      draft_message: draft,
      due_at: now.toISOString(),
    });
    if (!insErr) created++;
  }
  await logActivity(db, accountId, { actor: 'system', action: 'followup.sweep', payload: { candidates: candidates.length, created }, result: 'ok' });
  return created;
}

/**
 * Sends a chase task's follow-up: free text inside the 24-hour window,
 * the approved template outside it. Returns what happened, in a line.
 */
export async function sendFollowup(
  db: SupabaseClient,
  accountId: string,
  task: { id: string; contact_id: string | null; draft_message?: string | null },
  overrideText: string | null,
  template: { name: string | null; language: string },
  now = new Date(),
): Promise<string> {
  if (isReadOnly()) return "Read-only mode: nothing is sent from here. It's on your Send list. Open it there and send it from your phone.";
  if (!task.contact_id) return 'This task has no contact to message.';
  const text = (overrideText ?? task.draft_message ?? '').trim();
  if (!text) return 'There is no message to send. Reply "send: <your message>".';

  const { data: conv } = await db
    .from('conversations')
    .select('id, last_inbound_at, contact:contacts(name)')
    .eq('account_id', accountId)
    .eq('contact_id', task.contact_id)
    .order('last_message_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!conv) return 'No WhatsApp chat found for this contact on the business number.';

  const contactName = (conv.contact as unknown as { name: string | null } | null)?.name ?? null;
  if (withinServiceWindow(conv.last_inbound_at as string | null, now)) {
    await sendMessageToConversation(db, accountId, { conversationId: conv.id as string, messageType: 'text', contentText: text });
  } else if (template.name) {
    const line = text.replace(/^hi\s+[^,]+,\s*/i, '');
    await sendMessageToConversation(db, accountId, {
      conversationId: conv.id as string,
      messageType: 'template',
      templateName: template.name,
      templateLanguage: template.language,
      templateParams: [firstName(contactName), line],
    });
  } else {
    return "It's been more than 24 hours since they last wrote, so WhatsApp needs an approved template. Set up a follow-up template first, or send this one yourself.";
  }
  await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('account_id', accountId).eq('id', task.id);
  await logActivity(db, accountId, { actor: 'assistant', action: 'followup.sent', record_type: 'task', record_id: task.id, result: 'ok' });
  return 'Sent.';
}
