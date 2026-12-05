// ============================================================
// Hermes tasks — the "next step" engine.
//
// Pure helpers (validation, ranking, brief building) are kept free of
// I/O so they are unit-tested; the DB helpers below take the
// service-role Supabase client from `requireApiKey` and ALWAYS filter
// by account_id (the service role bypasses RLS).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeCallback,
  DEFAULT_CALLBACK_RULES,
  type CallbackIntent,
  type CallbackRules,
} from './callbacks';

export const TASK_TYPES = [
  'call',
  'whatsapp',
  'chase',
  'viewing',
  'paperwork',
  'callback',
  'approval',
  'nudge',
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export const TASK_STATUSES = ['open', 'done', 'snoozed', 'cancelled'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface TaskRow {
  id: string;
  account_id: string;
  contact_id: string | null;
  deal_id: string | null;
  unit_id: string | null;
  playbook: 'leasing' | 'sales';
  type: TaskType;
  title: string;
  reason: string | null;
  due_at: string;
  status: TaskStatus;
  priority: number;
  source: string;
  completed_at: string | null;
  draft_message?: string | null;
  created_at: string;
  updated_at: string;
}

export class HermesInputError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function optionalUuid(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string' || !UUID.test(v)) throw new HermesInputError(`'${key}' must be a UUID`);
  return v;
}

function isoTimestamp(v: unknown, key: string): string {
  if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) {
    throw new HermesInputError(`'${key}' must be an ISO 8601 timestamp`);
  }
  return new Date(v).toISOString();
}

/** Validates a create-task body into an insertable row (minus account_id). */
export function parseNewTask(body: Record<string, unknown>) {
  const type = body.type;
  if (typeof type !== 'string' || !(TASK_TYPES as readonly string[]).includes(type)) {
    throw new HermesInputError(`'type' must be one of ${TASK_TYPES.join(', ')}`);
  }
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) throw new HermesInputError("'title' is required");
  if (title.length > 300) throw new HermesInputError("'title' must be at most 300 characters");
  const priority = body.priority === undefined ? 2 : Number(body.priority);
  if (![1, 2, 3].includes(priority)) throw new HermesInputError("'priority' must be 1, 2 or 3");
  const playbook = body.playbook === undefined ? 'leasing' : body.playbook;
  if (playbook !== 'leasing' && playbook !== 'sales') {
    throw new HermesInputError("'playbook' must be 'leasing' or 'sales'");
  }
  return {
    type: type as TaskType,
    title,
    reason: typeof body.reason === 'string' ? body.reason : null,
    due_at: isoTimestamp(body.due_at, 'due_at'),
    priority,
    playbook,
    contact_id: optionalUuid(body, 'contact_id'),
    deal_id: optionalUuid(body, 'deal_id'),
    unit_id: optionalUuid(body, 'unit_id'),
  };
}

/** Validates a task update: complete, cancel, snooze (new due_at) or reschedule. */
export function parseTaskUpdate(body: Record<string, unknown>) {
  const updates: Record<string, unknown> = {};
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !(TASK_STATUSES as readonly string[]).includes(body.status)) {
      throw new HermesInputError(`'status' must be one of ${TASK_STATUSES.join(', ')}`);
    }
    updates.status = body.status;
    updates.completed_at = body.status === 'done' ? new Date().toISOString() : null;
  }
  if (body.due_at !== undefined) updates.due_at = isoTimestamp(body.due_at, 'due_at');
  if (body.status === 'snoozed' && body.due_at === undefined) {
    throw new HermesInputError("Snoozing needs a new 'due_at'");
  }
  // A snoozed task with a new date is simply open again at that date.
  if (updates.status === 'snoozed') updates.status = 'open';
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim()) throw new HermesInputError("'title' must be text");
    updates.title = body.title.trim();
  }
  if (Object.keys(updates).length === 0) throw new HermesInputError('Nothing to update');
  return updates;
}

/**
 * Orders open tasks so the ONE next action is first: overdue and due
 * tasks before future ones, then by priority (1 = highest), then by
 * due time. Future tasks are never "next" while something is due.
 */
export function rankOpenTasks<T extends Pick<TaskRow, 'due_at' | 'priority'>>(tasks: T[], now: Date): T[] {
  const nowMs = now.getTime();
  return [...tasks].sort((a, b) => {
    const aDue = Date.parse(a.due_at) <= nowMs ? 0 : 1;
    const bDue = Date.parse(b.due_at) <= nowMs ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;
    if (aDue === 0 && a.priority !== b.priority) return a.priority - b.priority;
    return Date.parse(a.due_at) - Date.parse(b.due_at);
  });
}

export interface CallKeyPoints {
  motivation?: string;
  budget_or_price?: string;
  timeline?: string;
  objections?: string;
  promises_made?: string;
  next_step?: string;
}

export interface ContactBriefInput {
  contact: { name: string | null; phone: string; contact_type: string | null; temperature: string | null };
  units: Array<{ building: string; unit_no: string; role: string; tenancy_end_date: string | null }>;
  calls: Array<{ occurred_at: string; summary: string | null; key_points: CallKeyPoints }>;
  openTasks: Array<{ title: string; due_at: string }>;
}

/** Builds the short pre-call brief Imran hears before a call. */
export function buildContactBrief(input: ContactBriefInput): string {
  const lines: string[] = [];
  const who = input.contact.name || input.contact.phone;
  const kind = [input.contact.temperature, input.contact.contact_type].filter(Boolean).join(' ');
  lines.push(kind ? `${who} (${kind}).` : `${who}.`);

  for (const u of input.units.slice(0, 3)) {
    const end = u.tenancy_end_date ? `, tenancy ends ${u.tenancy_end_date}` : '';
    lines.push(`${u.role} of ${u.building} ${u.unit_no}${end}.`);
  }

  if (input.calls.length === 0) {
    lines.push('You have not spoken before.');
  } else {
    const last = input.calls[0];
    const kp = last.key_points ?? {};
    lines.push(`Last spoke ${last.occurred_at.slice(0, 10)}: ${last.summary ?? 'no summary'}`);
    if (kp.budget_or_price) lines.push(`Price: ${kp.budget_or_price}.`);
    if (kp.timeline) lines.push(`Timeline: ${kp.timeline}.`);
    if (kp.objections) lines.push(`Concerns: ${kp.objections}.`);
    if (kp.promises_made) lines.push(`You promised: ${kp.promises_made}.`);
  }

  if (input.openTasks.length > 0) {
    lines.push(`Goal now: ${input.openTasks[0].title}.`);
  }
  return lines.join('\n');
}

// ------------------------------------------------------------
// DB helpers
// ------------------------------------------------------------

type Db = SupabaseClient;

export const TASK_SELECT =
  'id, account_id, contact_id, deal_id, unit_id, playbook, type, title, reason, due_at, status, priority, source, completed_at, draft_message, created_at, updated_at';

export async function logActivity(
  db: Db,
  accountId: string,
  entry: { actor: 'assistant' | 'user' | 'system' | 'hermes'; action: string; record_type?: string; record_id?: string; payload?: unknown; result?: string; error?: string },
): Promise<void> {
  const { error } = await db.from('activity_log').insert({ account_id: accountId, ...entry });
  if (error) console.error('[hermes] activity_log insert failed:', error);
}

export async function contactInAccount(db: Db, accountId: string, contactId: string): Promise<boolean> {
  const { data, error } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('id', contactId)
    .maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function loadCallbackRules(db: Db, accountId: string): Promise<{ rules: CallbackRules; timezone: string }> {
  const { data } = await db
    .from('assistant_settings')
    .select('callback_rules, timezone')
    .eq('account_id', accountId)
    .maybeSingle();
  const overrides = (data?.callback_rules ?? {}) as Partial<CallbackRules>;
  return { rules: { ...DEFAULT_CALLBACK_RULES, ...overrides }, timezone: data?.timezone ?? 'Asia/Dubai' };
}

/** Today's calendar date (YYYY-MM-DD) in a timezone. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Converts a local date + HH:mm in a timezone into a UTC ISO timestamp. */
export function localToUtcIso(date: string, time: string, timezone: string): string {
  const naive = Date.parse(`${date}T${time}:00Z`);
  // Offset of the timezone at that moment, in minutes.
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(naive));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  const offsetMs = asLocal - naive;
  return new Date(naive - offsetMs).toISOString();
}

export { computeCallback, type CallbackIntent };
