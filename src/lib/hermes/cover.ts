// ============================================================
// Cover mode: while Imran is busy, the AI answers his business
// WhatsApp AS HIM: first person, his tone, his openers, learned from
// his own past chats (style_examples).
//
// It keeps things moving (answers facts it has, qualifies, books
// next steps) and hands back anything that needs Imran himself:
// price, commission, exclusivity, offers, complaints, anything it
// isn't sure of. Holding replies sound like Imran ("let me check and
// come back to you shortly"). If someone asks outright whether
// they're talking to a person or a bot, it answers honestly.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { isReadOnly } from '@/lib/whatsapp/read-only';
import { noteToOperator, saveReplyDraft } from './outbox';
import { loadSendingSettings, scheduleCoverReply } from './reply-outbox';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { buildConversationContext } from '@/lib/ai/context';
import { loadContactBrief } from './brief';
import { pickExamples } from './style';
import { deAI, loadAllExamples, loadStyleProfile, styleSection, type StyleAudience, type StyleProfile } from './style-profile';
import { audienceOfType } from './style-audience';
import { validCallback } from './notes-extract';
import { computeCallback, type CallbackIntent, type Temperature } from './callbacks';
import { loadCallbackRules, localToUtcIso, logActivity, todayIn } from './tasks';
import { alertHot } from './hot-alert';

export interface CoverDecision {
  reply: string | null;
  handoff: boolean;
  handoff_reason: string | null;
  urgent: boolean;
  /** How ready they are, judged from this chat. */
  temperature: Temperature | null;
  /** When to follow up, from what they said about timing. */
  callback: CallbackIntent | null;
  /** One line on their timeline, for Imran ("moving in by 1 Feb", "selling after handover Q4"). */
  timeline_note: string | null;
}

export interface CoverPromptInput {
  operatorName: string;
  today: string;
  brief: string | null;
  coverNotes: string | null;
  /** The AI note-taker's running summary of this client. */
  summary?: string | null;
  examples: Array<{ context: string | null; reply: string }>;
  /** His learned style (guide + measured habits). */
  style?: StyleProfile | null;
  /** Who he's writing to: clients get his client voice, agents his colleague voice. */
  audience?: StyleAudience;
}

export function buildCoverPrompt(x: CoverPromptInput): string {
  const examples = x.examples
    .map((e, i) => `Example ${i + 1}\n${e.context ? `Them: ${e.context}\n` : ''}${x.operatorName}: ${e.reply}`)
    .join('\n\n');
  return [
    `You are writing WhatsApp replies as ${x.operatorName}, a Dubai real-estate broker (leasing first, some sales), while he is busy. Write in the first person, as ${x.operatorName}. Today is ${x.today} (Asia/Dubai).`,
    '',
    styleSection(x.operatorName, x.style ?? null, x.audience ?? 'client'),
    '- In this chat, his own earlier messages (the assistant turns) show exactly how he talks to this person: match them.',
    '- Goes straight to facts: availability, furnished or not, price, access for viewings, title deed and Emirates ID early. One question at a time.',
    '',
    'READ THE WHOLE CHAT FIRST:',
    '- The messages are the conversation so far, oldest first, and the client notes below summarise everything before that. Read all of it before writing.',
    '- Reply to the conversation, not just the last message: answer anything they asked earlier that has not been answered yet, keep promises already made, and pick up where it left off.',
    '- Never ask for something they already told you (building, unit, budget, dates, furnishing). Refer to details they gave when it helps ("for the 2BR in Burj Crown…").',
    '- If several messages came in a row, answer them together in one natural reply.',
    '',
    'HARD RULES:',
    '- Never agree or negotiate price, rent, commission, exclusivity or an offer, and never accept or reject one. Say you\'ll check and come back shortly, and hand off.',
    '- Never invent facts, clients, viewings, prices or availability. Use only what is in the facts below or the chat. If you don\'t know, say you\'ll confirm shortly and hand off.',
    '- Never share another client\'s or owner\'s details.',
    '- Never send contracts, bank details or personal ID numbers.',
    '- If they ask whether they are talking to a real person, a bot, AI or an assistant, answer honestly: you\'re helping ' + `${x.operatorName} with his messages right now and he will follow up personally. Then hand off.`,
    '- Hand off (and send only a short natural holding reply) for: price/commission/offers, complaints or anger, legal or payment issues, anything urgent, anything personal, or anything you are not sure about.',
    '- If no reply is needed (e.g. "ok", "thanks", an emoji), set reply to null.',
    '',
    'TIMELINES AND URGENCY (always assess, even when you hand off):',
    '- Listen for dates and timing: move-in or move-out dates, tenancy end, notice given, handover, "after Ramadan", "next month", decision deadlines, other agents involved, viewings elsewhere.',
    '- If timing is missing and it matters, ask for it naturally in one short question (e.g. "When are you looking to move in?", "When does the current tenant leave?").',
    '- temperature: "hot" = ready within ~2 weeks, wants to view or has a date/budget; "warm" = 2 weeks to 3 months; "nurture" = 3+ months or "later"; "cold" = not interested. null if you can\'t tell.',
    '- callback: when Imran should follow up, using one of: {"kind":"tenant_leaving","leaveDate":"YYYY-MM-DD"} | {"kind":"renewed","tenancyEndDate"?:"YYYY-MM-DD"} | {"kind":"selling_later","saleDate":"YYYY-MM-DD"} | {"kind":"call_on","date":"YYYY-MM-DD","time"?:"HH:mm"} | {"kind":"tenancy_end","tenancyEndDate":"YYYY-MM-DD"} | {"kind":"no_clear_answer","temperature":"hot"|"warm"|"nurture"|"cold"}. Resolve relative dates against today. null if nothing to schedule.',
    '- timeline_note: one short line Imran can read at a glance, or null.',
    '- Set urgent true for: a hot lead ready to view or sign now, someone about to go with another agent, or anything time-critical today.',
    '',
    'CLIENT NOTES (from the note-taker, covering the whole history):',
    x.summary ?? '(none yet)',
    '',
    'FACTS ABOUT THIS CONTACT:',
    x.brief ?? 'No record yet: treat them as a new enquiry and qualify gently.',
    x.coverNotes ? `\nCURRENT NOTES FROM ${x.operatorName.toUpperCase()}:\n${x.coverNotes}` : '',
    '',
    `HOW ${x.operatorName.toUpperCase()} REPLIED IN SIMILAR MOMENTS (real messages: copy the voice, not the facts):`,
    examples || '(no examples yet)',
    '',
    'Return ONLY JSON: {"reply": string | null, "handoff": boolean, "handoff_reason": string | null, "urgent": boolean, "temperature": "hot"|"warm"|"nurture"|"cold"|null, "callback": object | null, "timeline_note": string | null}',
  ].join('\n');
}

const UNREADABLE: CoverDecision = {
  reply: null, handoff: true, handoff_reason: 'AI output unreadable', urgent: false,
  temperature: null, callback: null, timeline_note: null,
};

/**
 * Keeps exactly one open follow-up per contact: moves the existing
 * assistant callback to the new date, or creates one.
 */
export async function scheduleFollowUp(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  contactLabel: string,
  intent: CallbackIntent,
  timelineNote: string | null,
): Promise<string> {
  const { rules, timezone } = await loadCallbackRules(db, accountId);
  const cb = computeCallback(intent, todayIn(timezone), rules);
  const dueAt = localToUtcIso(cb.date, cb.time, timezone);
  const reason = timelineNote ? `${timelineNote}. ${cb.reason}` : cb.reason;
  const { data: existing } = await db
    .from('tasks')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'open')
    .eq('type', 'callback')
    .eq('source', 'assistant')
    .order('due_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (existing) {
    await db.from('tasks').update({ due_at: dueAt, reason, priority: cb.overdue ? 1 : 2 }).eq('account_id', accountId).eq('id', existing.id);
  } else {
    await db.from('tasks').insert({
      account_id: accountId, contact_id: contactId, type: 'callback', source: 'assistant',
      title: `Follow up with ${contactLabel}`, reason, due_at: dueAt, priority: cb.overdue ? 1 : 2,
    });
  }
  return cb.date;
}

export function parseCoverDecision(text: string): CoverDecision {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    // Unparseable output is never sent: hand it to Imran.
    return UNREADABLE;
  }
  try {
    const o = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
    const reply = typeof o.reply === 'string' && o.reply.trim() ? o.reply.trim().slice(0, 1500) : null;
    return {
      reply,
      handoff: o.handoff === true,
      handoff_reason: typeof o.handoff_reason === 'string' ? o.handoff_reason.slice(0, 300) : null,
      urgent: o.urgent === true,
      temperature: ['hot', 'warm', 'nurture', 'cold'].includes(o.temperature as string) ? (o.temperature as Temperature) : null,
      callback: validCallback(o.callback),
      timeline_note: typeof o.timeline_note === 'string' && o.timeline_note.trim() ? o.timeline_note.trim().slice(0, 200) : null,
    };
  } catch {
    return UNREADABLE;
  }
}

/** Contact types whose messages get a drafted reply outside cover mode. */
export const PIPELINE_TYPES = new Set(['owner', 'tenant', 'buyer', 'investor']);

import { coverActive } from './cover-state';
export { coverActive };

export interface CoverSettings {
  operator_name: string;
  timezone: string;
  cover_started_at: string | null;
  cover_max_replies: number;
  cover_notes: string | null;
  operator_conversation_id: string | null;
}

async function notifyOperator(db: SupabaseClient, accountId: string, s: CoverSettings, text: string) {
  try {
    await noteToOperator(db, accountId, s.operator_conversation_id, text, 'alert');
  } catch (err) {
    console.error('[hermes/cover] operator alert failed:', (err as Error).message);
  }
}

/** Handles one inbound client message while cover mode is on. */
export async function handleCoverMessage(
  db: SupabaseClient,
  accountId: string,
  s: CoverSettings,
  conversationId: string,
  contactId: string,
  incomingText: string,
  opts: { pipelineOnly?: boolean; draftOnly?: boolean } = {},
): Promise<void> {
  const { data: contact } = await db
    .from('contacts')
    .select('name, phone, contact_type, do_not_contact')
    .eq('account_id', accountId)
    .eq('id', contactId)
    .maybeSingle();
  if (!contact || contact.do_not_contact || contact.contact_type === 'other') return;
  // Outside cover mode, only draft for people tagged as pipeline, never personal chats.
  if (opts.pipelineOnly && !PIPELINE_TYPES.has(contact.contact_type as string)) return;

  // Cap replies per conversation in this cover window.
  const since = s.cover_started_at ?? new Date(Date.now() - 12 * 3600_000).toISOString();
  const { count } = await db
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', accountId)
    .eq('action', 'cover.reply')
    .eq('record_id', conversationId)
    .gte('created_at', since);
  if ((count ?? 0) >= s.cover_max_replies) {
    await logActivity(db, accountId, {
      actor: 'assistant', action: 'cover.handoff', record_type: 'conversation', record_id: conversationId,
      payload: { contact: contact.name ?? contact.phone, reason: 'Reply limit reached', last_message: incomingText.slice(0, 200) },
    });
    return;
  }

  const config = await loadAiConfig(db, accountId, { requireActive: false });
  if (!config) {
    await logActivity(db, accountId, {
      actor: 'assistant', action: 'cover.handoff', record_type: 'conversation', record_id: conversationId,
      payload: { contact: contact.name ?? contact.phone, reason: 'No AI provider configured', last_message: incomingText.slice(0, 200) },
    });
    return;
  }

  // Clients get his client voice; agents his colleague voice. Banter never reaches a client.
  const audience: StyleAudience = audienceOfType(contact.contact_type as string | null) === 'colleague' ? 'colleague' : 'client';
  const [brief, history, allExamples, summaryRes, style] = await Promise.all([
    loadContactBrief(db, accountId, contactId),
    buildConversationContext(db, conversationId, 60),
    loadAllExamples(db, accountId, audience),
    db.from('contacts').select('ai_summary').eq('account_id', accountId).eq('id', contactId).maybeSingle(),
    loadStyleProfile(db, accountId),
  ]);
  // Match his past replies against what they've said recently, not only the last line.
  const recentTheirs = history.filter((m) => m.role === 'user').slice(-5).map((m) => m.content).join('\n');
  const examples = pickExamples(allExamples, recentTheirs || incomingText, 30);

  const ask = () => generateReply({
    config,
    systemPrompt: buildCoverPrompt({
      operatorName: s.operator_name,
      today: todayIn(s.timezone),
      brief: brief?.text ?? null,
      coverNotes: s.cover_notes,
      summary: (summaryRes.data?.ai_summary as string | null | undefined) ?? null,
      examples,
      style,
      audience,
    }),
    messages: history.length ? history : [{ role: 'user', content: incomingText }],
  });
  let decision = parseCoverDecision((await ask()).text);
  // A garbled answer is the AI's problem, not Imran's: try once more, then let it go quietly.
  if (decision === UNREADABLE) decision = parseCoverDecision((await ask()).text);
  if (decision !== UNREADABLE && decision.reply) decision = { ...decision, reply: deAI(decision.reply) };
  if (decision === UNREADABLE) {
    await logActivity(db, accountId, {
      actor: 'assistant', action: 'cover.unreadable', record_type: 'conversation', record_id: conversationId,
      payload: { contact: contact.name ?? contact.phone }, result: 'error',
    });
    return;
  }

  const label = contact.name ?? contact.phone;
  if (decision.reply) {
    const sending = await loadSendingSettings(db, accountId);
    // Only to tagged pipeline clients: never friends, family or untagged numbers.
    if (!opts.draftOnly && sending.cover_send_enabled && coverActive(sending.cover_until) && contact.phone && PIPELINE_TYPES.has(contact.contact_type as string)) {
      // Sending switched on and cover mode on: it goes out through the reader, at his pace.
      const at = await scheduleCoverReply(db, accountId, { contactId, conversationId, phone: contact.phone, text: decision.reply }, sending);
      // Also on the Send list, so nothing is missed if the reader is offline. Sending it closes this.
      await saveReplyDraft(db, accountId, {
        contactId, label, draft: decision.reply, urgent: decision.urgent,
        reason: `Goes out automatically around ${new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: sending.timezone })} unless you reply first. They said: ${incomingText.slice(0, 160)}`,
      });
      await logActivity(db, accountId, {
        actor: 'assistant', action: 'cover.scheduled', record_type: 'conversation', record_id: conversationId,
        payload: { contact: label, said: incomingText.slice(0, 200), reply: decision.reply.slice(0, 300), send_after: at },
      });
    } else if (opts.draftOnly || isReadOnly()) {
      // Read-only: never sent. Imran sends it from his phone off the Send list.
      await saveReplyDraft(db, accountId, {
        contactId, label, draft: decision.reply, urgent: decision.urgent,
        reason: `They said: ${incomingText.slice(0, 200)}`,
      });
      await logActivity(db, accountId, {
        actor: 'assistant', action: 'cover.draft', record_type: 'conversation', record_id: conversationId,
        payload: { contact: label, said: incomingText.slice(0, 200), drafted: decision.reply.slice(0, 300) },
      });
    } else {
      await sendMessageToConversation(db, accountId, { conversationId, messageType: 'text', contentText: decision.reply });
      await logActivity(db, accountId, {
        actor: 'assistant', action: 'cover.reply', record_type: 'conversation', record_id: conversationId,
        payload: { contact: label, said: incomingText.slice(0, 200), replied: decision.reply.slice(0, 300) },
      });
    }
  }
  if (decision.temperature) {
    await db.from('contacts').update({ temperature: decision.temperature }).eq('account_id', accountId).eq('id', contactId);
  }
  const intent = decision.callback ?? (decision.temperature ? { kind: 'no_clear_answer' as const, temperature: decision.temperature } : null);
  if (intent) {
    try {
      const date = await scheduleFollowUp(db, accountId, contactId, label, intent, decision.timeline_note);
      await logActivity(db, accountId, {
        actor: 'assistant', action: 'cover.followup', record_type: 'conversation', record_id: conversationId,
        payload: { contact: label, date, temperature: decision.temperature, timeline: decision.timeline_note },
      });
    } catch (err) {
      console.error('[hermes/cover] follow-up scheduling failed:', (err as Error).message);
    }
  }
  if (decision.urgent && !decision.handoff) {
    await notifyOperator(db, accountId, s, `Hot: ${label}. ${decision.timeline_note ?? ''}\n"${incomingText.slice(0, 200)}"`);
  }

  if (decision.handoff) {
    await logActivity(db, accountId, {
      actor: 'assistant', action: 'cover.handoff', record_type: 'conversation', record_id: conversationId,
      payload: { contact: contact.name ?? contact.phone, reason: decision.handoff_reason, last_message: incomingText.slice(0, 200) },
    });
    // One "needs you" per person: a newer question updates it instead of stacking another.
    const needsYou = {
      title: `Reply to ${contact.name ?? contact.phone}: ${decision.handoff_reason ?? 'needs you'}`,
      reason: `They said: ${incomingText.slice(0, 200)}`,
      due_at: new Date().toISOString(),
      priority: 1,
    };
    const { data: openAsk } = await db.from('tasks').select('id')
      .eq('account_id', accountId).eq('contact_id', contactId).eq('type', 'approval').eq('source', 'assistant').eq('status', 'open')
      .like('title', 'Reply to%').limit(1).maybeSingle();
    if (openAsk) await db.from('tasks').update(needsYou).eq('id', openAsk.id);
    else await db.from('tasks').insert({ account_id: accountId, contact_id: contactId, type: 'approval', source: 'assistant', ...needsYou });
    if (decision.urgent) {
      await alertHot(db, accountId, {
        contactId, conversationId, who: contact.name ?? contact.phone ?? 'A client', phone: contact.phone ?? null,
        why: decision.handoff_reason ?? 'needs you now', said: incomingText, timezone: s.timezone ?? 'Asia/Dubai',
      }).catch((e) => console.error('[hermes/cover] hot alert:', e));
      await notifyOperator(db, accountId, s, `Urgent: ${contact.name ?? contact.phone} needs you. ${decision.handoff_reason ?? ''}\n"${incomingText.slice(0, 200)}"`);
    }
  }
}

/** Builds the hand-back summary from the cover window's activity. */
export function buildHandback(
  rows: Array<{ action: string; record_id: string | null; payload: Record<string, unknown> | null }>,
): string {
  if (rows.length === 0) return 'While you were away: no business messages came in.';
  const byConv = new Map<string, { contact: string; replies: number; handoffs: string[]; timeline: string | null }>();
  for (const r of rows) {
    const key = r.record_id ?? 'unknown';
    const entry = byConv.get(key) ?? { contact: String(r.payload?.contact ?? 'Unknown'), replies: 0, handoffs: [], timeline: null };
    if (r.action === 'cover.reply') entry.replies++;
    if (r.action === 'cover.handoff') entry.handoffs.push(String(r.payload?.reason ?? 'needs you'));
    if (r.action === 'cover.followup') {
      const bits = [r.payload?.temperature, r.payload?.timeline, r.payload?.date ? `follow-up ${r.payload.date}` : null].filter(Boolean);
      if (bits.length) entry.timeline = bits.join(', ');
    }
    byConv.set(key, entry);
  }
  const needYou = [...byConv.values()].filter((c) => c.handoffs.length);
  const handled = [...byConv.values()].filter((c) => !c.handoffs.length);
  const lines = [`While you were away: ${byConv.size} chats, ${handled.length} handled.`];
  if (needYou.length) {
    lines.push('Need you:');
    needYou.forEach((c, i) =>
      lines.push(`${i + 1}. ${c.contact}: ${c.handoffs[c.handoffs.length - 1]}${c.timeline ? ` (${c.timeline})` : ''}`),
    );
  }
  if (handled.length) {
    lines.push('Handled:');
    handled.forEach((c) => lines.push(`- ${c.contact}${c.timeline ? ` (${c.timeline})` : ''}`));
  }
  return lines.join('\n');
}
