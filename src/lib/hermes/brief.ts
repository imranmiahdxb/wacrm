// ============================================================
// Loads everything needed for a contact's pre-call brief.
// Account-scoped on every query (service-role client bypasses RLS).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { buildContactBrief, type CallKeyPoints } from './tasks';

export interface ContactBrief {
  contact_id: string;
  name: string | null;
  phone: string;
  text: string;
  last_call_at: string | null;
  open_tasks: Array<{ id: string; title: string; due_at: string }>;
}

export async function loadContactBrief(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
): Promise<ContactBrief | null> {
  const { data: contact, error } = await db
    .from('contacts')
    .select('id, name, phone, contact_type, temperature, ai_summary')
    .eq('account_id', accountId)
    .eq('id', contactId)
    .maybeSingle();
  if (error) throw error;
  if (!contact) return null;

  const [unitsRes, callsRes, tasksRes] = await Promise.all([
    db
      .from('contact_units')
      .select('role, units(building, unit_no, tenancy_end_date)')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .limit(5),
    db
      .from('calls')
      .select('occurred_at, summary, key_points')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .order('occurred_at', { ascending: false })
      .limit(3),
    db
      .from('tasks')
      .select('id, title, due_at')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .eq('status', 'open')
      .order('due_at', { ascending: true })
      .limit(5),
  ]);
  for (const r of [unitsRes, callsRes, tasksRes]) if (r.error) throw r.error;

  type UnitJoin = { role: string; units: { building: string; unit_no: string; tenancy_end_date: string | null } | null };
  const units = ((unitsRes.data ?? []) as unknown as UnitJoin[])
    .filter((u) => u.units)
    .map((u) => ({ role: u.role, ...(u.units as NonNullable<UnitJoin['units']>) }));
  const calls = (callsRes.data ?? []) as Array<{ occurred_at: string; summary: string | null; key_points: CallKeyPoints }>;
  const openTasks = (tasksRes.data ?? []) as Array<{ id: string; title: string; due_at: string }>;

  return {
    contact_id: contact.id,
    name: contact.name,
    phone: contact.phone,
    text: buildContactBrief({ contact, units, calls, openTasks }) + (contact.ai_summary ? `\n\nAI notes from the WhatsApp chat:\n${contact.ai_summary}` : ''),
    last_call_at: calls[0]?.occurred_at ?? null,
    open_tasks: openTasks,
  };
}
