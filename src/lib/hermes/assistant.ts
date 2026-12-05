// ============================================================
// The WhatsApp assistant's operator channel.
//
// Imran messages the business number from his own phone; this turns
// each message into one action and replies in one or two short lines.
// One next action at a time, nothing forgotten: anything that isn't a
// command is saved as a to-do.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { sendMessageToConversation } from '@/lib/whatsapp/send-message';
import { loadAiConfig } from '@/lib/ai/config';
import { generateReply } from '@/lib/ai/generate';
import { humanDate } from './callbacks';
import { logCall } from './calls';
import { loadContactBrief } from './brief';
import { OPERATOR_HELP, parseOperatorCommand } from './operator';
import { buildExtractionPrompt, parseExtraction, readBack, type ExtractedNotes } from './notes-extract';
import { TASK_SELECT, localToUtcIso, logActivity, rankOpenTasks, todayIn, type TaskRow } from './tasks';

interface Settings {
  operator_phone: string | null;
  timezone: string;
  current_task_id: string | null;
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const digits = (s: string) => s.replace(/\D/g, '').replace(/^00/, '');
  return Boolean(a && b && digits(a).length >= 8 && digits(a) === digits(b));
}

export async function loadSettings(db: SupabaseClient, accountId: string): Promise<Settings> {
  const { data } = await db
    .from('assistant_settings')
    .select('operator_phone, timezone, current_task_id')
    .eq('account_id', accountId)
    .maybeSingle();
  return {
    operator_phone: data?.operator_phone ?? null,
    timezone: data?.timezone ?? 'Asia/Dubai',
    current_task_id: data?.current_task_id ?? null,
  };
}

async function setState(db: SupabaseClient, accountId: string, patch: Record<string, unknown>) {
  await db.from('assistant_settings').upsert({ account_id: accountId, ...patch }, { onConflict: 'account_id' });
}

async function reply(db: SupabaseClient, accountId: string, conversationId: string, text: string) {
  await sendMessageToConversation(db, accountId, { conversationId, messageType: 'text', contentText: text.slice(0, 4000) });
}

async function openTasks(db: SupabaseClient, accountId: string): Promise<TaskRow[]> {
  const { data, error } = await db
    .from('tasks')
    .select(TASK_SELECT)
    .eq('account_id', accountId)
    .eq('status', 'open')
    .order('due_at', { ascending: true })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as TaskRow[];
}

async function presentNext(db: SupabaseClient, accountId: string, timezone: string): Promise<string> {
  const now = new Date();
  const tasks = await openTasks(db, accountId);
  const due = tasks.filter((t) => Date.parse(t.due_at) <= now.getTime());
  const next = rankOpenTasks(tasks, now)[0];
  if (!next || Date.parse(next.due_at) > now.getTime()) {
    await setState(db, accountId, { current_task_id: null });
    if (!next) return 'All clear. Nothing open.';
    return `All clear for now. Next one is due ${humanDate(todayIn(timezone, new Date(next.due_at)))}: ${next.title}.`;
  }
  await setState(db, accountId, { current_task_id: next.id });
  const brief = next.contact_id ? await loadContactBrief(db, accountId, next.contact_id) : null;
  const header = `${due.length} due. Now: ${next.title}${next.reason ? ` (${next.reason})` : ''}`;
  const phone = brief ? `\nNumber: ${brief.phone}` : '';
  return brief ? `${header}\n${brief.text}${phone}` : header;
}

async function extractNotes(db: SupabaseClient, accountId: string, notes: string, timezone: string): Promise<ExtractedNotes> {
  const config = await loadAiConfig(db, accountId, { requireActive: false });
  if (!config) return { summary: notes.slice(0, 500), key_points: {}, callback: null, sale_interest: false };
  const result = await generateReply({
    config,
    systemPrompt: buildExtractionPrompt(todayIn(timezone)),
    messages: [{ role: 'user', content: notes }],
  });
  try {
    return parseExtraction(result.text);
  } catch {
    return { summary: notes.slice(0, 500), key_points: {}, callback: null, sale_interest: false };
  }
}

async function saveNotes(
  db: SupabaseClient,
  accountId: string,
  task: TaskRow | null,
  notes: string,
  timezone: string,
  completeTask: boolean,
): Promise<string> {
  if (!task?.contact_id) {
    // No contact in focus: keep the notes as a to-do rather than lose them.
    await db.from('tasks').insert({
      account_id: accountId, type: 'nudge', title: `File these notes: ${notes.slice(0, 250)}`,
      due_at: new Date().toISOString(), source: 'assistant', priority: 2,
    });
    return 'No contact in focus, so I saved your notes as a to-do. Say "next" to start a call.';
  }
  const x = await extractNotes(db, accountId, notes, timezone);
  const result = await logCall(db, accountId, {
    contact_id: task.contact_id,
    consent: 'debrief_only',
    summary: x.summary || null,
    key_points: x.key_points,
    callback: x.callback,
    complete_task_id: completeTask ? task.id : undefined,
  });
  if (x.sale_interest) {
    await db.from('contacts').update({ sale_interest: true }).eq('account_id', accountId).eq('id', task.contact_id);
  }
  const nextTask = result?.next_task as { due_at?: string; reason?: string } | null | undefined;
  const label = nextTask?.due_at ? `${nextTask.reason ?? 'follow-up'} on ${humanDate(todayIn(timezone, new Date(nextTask.due_at)))}` : null;
  return readBack(x, label);
}

async function currentTask(db: SupabaseClient, accountId: string, id: string | null): Promise<TaskRow | null> {
  if (!id) return null;
  const { data } = await db.from('tasks').select(TASK_SELECT).eq('account_id', accountId).eq('id', id).maybeSingle();
  return (data as TaskRow | null) ?? null;
}

/** Handles one message from the operator. Returns the reply text (also sent on WhatsApp). */
export async function handleOperatorMessage(
  db: SupabaseClient,
  accountId: string,
  conversationId: string,
  text: string,
): Promise<string> {
  const settings = await loadSettings(db, accountId);
  const cmd = parseOperatorCommand(text);
  const tz = settings.timezone;
  let out: string;

  switch (cmd.kind) {
    case 'help':
      out = OPERATOR_HELP;
      break;
    case 'next':
      out = await presentNext(db, accountId, tz);
      break;
    case 'count': {
      const now = Date.now();
      const tasks = await openTasks(db, accountId);
      out = `${tasks.filter((t) => Date.parse(t.due_at) <= now).length} due now, ${tasks.length} open in total.`;
      break;
    }
    case 'done': {
      const task = await currentTask(db, accountId, settings.current_task_id);
      if (!task) {
        out = 'Nothing in focus. Say "next" to start.';
        break;
      }
      if (cmd.notes) {
        out = await saveNotes(db, accountId, task, cmd.notes, tz, true);
      } else {
        await db.from('tasks').update({ status: 'done', completed_at: new Date().toISOString() }).eq('account_id', accountId).eq('id', task.id);
        out = 'Done.';
        if (task.contact_id) out += ' When should I bring them back? Reply "notes: …" with what they said.';
      }
      out += `\n\n${await presentNext(db, accountId, tz)}`;
      break;
    }
    case 'notes': {
      const task = await currentTask(db, accountId, settings.current_task_id);
      out = await saveNotes(db, accountId, task, cmd.notes, tz, false);
      break;
    }
    case 'skip':
    case 'snooze': {
      const task = await currentTask(db, accountId, settings.current_task_id);
      if (!task) {
        out = 'Nothing in focus. Say "next" to start.';
        break;
      }
      const minutes = cmd.kind === 'skip' ? 24 * 60 : cmd.minutes;
      const dueAt = new Date(Date.now() + minutes * 60_000).toISOString();
      await db.from('tasks').update({ due_at: dueAt }).eq('account_id', accountId).eq('id', task.id);
      out = `Moved to ${humanDate(todayIn(tz, new Date(dueAt)))}.\n\n${await presentNext(db, accountId, tz)}`;
      break;
    }
    case 'cover': {
      const until = cmd.until ? localToUtcIso(todayIn(tz), cmd.until, tz) : new Date(Date.now() + 2 * 3600_000).toISOString();
      await setState(db, accountId, { cover_until: until });
      out = `Covering your WhatsApp until ${cmd.until ?? 'in 2 hours'}. I won't agree price, commission or exclusivity. Say "back" to stop.`;
      break;
    }
    case 'back':
      await setState(db, accountId, { cover_until: null });
      out = 'Welcome back. Cover mode off.';
      break;
    case 'note_to_self':
    default: {
      const noteText = cmd.kind === 'note_to_self' ? cmd.text : text;
      await db.from('tasks').insert({
        account_id: accountId, type: 'nudge', title: noteText.slice(0, 300),
        due_at: localToUtcIso(todayIn(tz), '18:00', tz), source: 'assistant', priority: 2,
      });
      out = 'Saved to your list for today.';
    }
  }

  await reply(db, accountId, conversationId, out);
  await logActivity(db, accountId, { actor: 'assistant', action: `operator.${cmd.kind}`, result: 'ok' });
  return out;
}
