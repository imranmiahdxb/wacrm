// ============================================================
// Log a call's key points and book the follow-up in one step.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import type { CallbackIntent } from './callbacks';
import {
  HermesInputError,
  computeCallback,
  contactInAccount,
  loadCallbackRules,
  localToUtcIso,
  logActivity,
  todayIn,
  TASK_SELECT,
  type CallKeyPoints,
} from './tasks';

const CONSENT = ['announced', 'refused', 'debrief_only'] as const;
const CHANNELS = ['phone', 'whatsapp_call', 'in_person'] as const;
const KEY_POINT_FIELDS = ['motivation', 'budget_or_price', 'timeline', 'objections', 'promises_made', 'next_step'] as const;
const INTENT_KINDS = ['tenant_leaving', 'renewed', 'selling_later', 'call_on', 'tenancy_end', 'no_clear_answer'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ParsedCall {
  contact_id: string;
  consent: (typeof CONSENT)[number];
  channel: (typeof CHANNELS)[number];
  summary: string | null;
  key_points: CallKeyPoints;
  callback: CallbackIntent | null;
  complete_task_id: string | null;
}

export function parseCallBody(body: Record<string, unknown>): ParsedCall {
  const contactId = body.contact_id;
  if (typeof contactId !== 'string' || !UUID.test(contactId)) throw new HermesInputError("'contact_id' must be a UUID");
  const consent = body.consent;
  if (typeof consent !== 'string' || !(CONSENT as readonly string[]).includes(consent)) {
    throw new HermesInputError(`'consent' must be one of ${CONSENT.join(', ')}`);
  }
  const channel = body.channel === undefined ? 'phone' : body.channel;
  if (typeof channel !== 'string' || !(CHANNELS as readonly string[]).includes(channel)) {
    throw new HermesInputError(`'channel' must be one of ${CHANNELS.join(', ')}`);
  }

  const keyPoints: CallKeyPoints = {};
  if (body.key_points !== undefined) {
    if (!body.key_points || typeof body.key_points !== 'object') throw new HermesInputError("'key_points' must be an object");
    const kp = body.key_points as Record<string, unknown>;
    for (const f of KEY_POINT_FIELDS) {
      if (kp[f] === undefined || kp[f] === null) continue;
      if (typeof kp[f] !== 'string') throw new HermesInputError(`'key_points.${f}' must be text`);
      keyPoints[f] = (kp[f] as string).slice(0, 1000);
    }
  }

  let callback: CallbackIntent | null = null;
  if (body.callback !== undefined && body.callback !== null) {
    const cb = body.callback as Record<string, unknown>;
    if (typeof cb !== 'object' || !(INTENT_KINDS as readonly string[]).includes(String(cb.kind))) {
      throw new HermesInputError(`'callback.kind' must be one of ${INTENT_KINDS.join(', ')}`);
    }
    callback = cb as unknown as CallbackIntent;
  }

  const completeTaskId = body.complete_task_id;
  if (completeTaskId !== undefined && completeTaskId !== null && (typeof completeTaskId !== 'string' || !UUID.test(completeTaskId))) {
    throw new HermesInputError("'complete_task_id' must be a UUID");
  }

  return {
    contact_id: contactId,
    consent: consent as ParsedCall['consent'],
    channel: channel as ParsedCall['channel'],
    summary: typeof body.summary === 'string' ? body.summary.slice(0, 2000) : null,
    key_points: keyPoints,
    callback,
    complete_task_id: (completeTaskId as string | undefined) ?? null,
  };
}

/**
 * Saves the call, completes the task it answers (if given) and books
 * the follow-up. Returns null when the contact isn't in this account.
 */
export async function logCall(db: SupabaseClient, accountId: string, body: Record<string, unknown>) {
  const call = parseCallBody(body);
  if (!(await contactInAccount(db, accountId, call.contact_id))) return null;

  // Compute the follow-up first, so a bad callback date fails before anything is written.
  let nextTask: Record<string, unknown> | null = null;
  if (call.callback) {
    const { rules, timezone } = await loadCallbackRules(db, accountId);
    let cb;
    try {
      cb = computeCallback(call.callback, todayIn(timezone), rules);
    } catch (e) {
      throw new HermesInputError(`Invalid callback: ${(e as Error).message}`);
    }
    nextTask = {
      account_id: accountId,
      contact_id: call.contact_id,
      type: 'callback',
      title: call.key_points.next_step || 'Follow-up call',
      reason: cb.reason,
      due_at: localToUtcIso(cb.date, cb.time, timezone),
      priority: cb.overdue ? 1 : 2,
      source: 'assistant',
    };
  }

  let nextTaskRow: { id: string } | null = null;
  if (nextTask) {
    const { data, error } = await db.from('tasks').insert(nextTask).select(TASK_SELECT).single();
    if (error) throw error;
    nextTaskRow = data;
  }

  const { data: callRow, error: callErr } = await db
    .from('calls')
    .insert({
      account_id: accountId,
      contact_id: call.contact_id,
      channel: call.channel,
      consent: call.consent,
      summary: call.summary,
      key_points: call.key_points,
      next_task_id: nextTaskRow?.id ?? null,
    })
    .select('id, contact_id, occurred_at, channel, consent, summary, key_points, next_task_id')
    .single();
  if (callErr) throw callErr;

  if (call.complete_task_id) {
    await db
      .from('tasks')
      .update({ status: 'done', completed_at: new Date().toISOString() })
      .eq('account_id', accountId)
      .eq('id', call.complete_task_id)
      .eq('contact_id', call.contact_id);
  }

  await logActivity(db, accountId, {
    actor: 'hermes',
    action: 'call.logged',
    record_type: 'call',
    record_id: callRow.id,
    payload: { next_task_id: nextTaskRow?.id ?? null },
    result: 'ok',
  });

  return { call: callRow, next_task: nextTaskRow };
}
