// ============================================================
// Saves parsed owner rows: contacts (deduped by phone), units
// (deduped by building + unit), the owner link, and a renewal
// follow-up for every tenancy ending in the next 150 days.
// Works in chunks so an 11,000-row sheet imports in one go.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { computeCallback, DEFAULT_CALLBACK_RULES } from './callbacks';
import type { OwnerImportRow } from './owners-import';
import { localToUtcIso, logActivity, todayIn } from './tasks';

const CHUNK = 500;

export interface OwnerStoreResult {
  contactsCreated: number;
  contactsUpdated: number;
  units: number;
  links: number;
  followUps: number;
}

function chunks<T>(arr: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined)) as Partial<T>;
}

export async function storeOwners(
  db: SupabaseClient,
  accountId: string,
  rows: OwnerImportRow[],
  source: string,
  timezone = 'Asia/Dubai',
): Promise<OwnerStoreResult> {
  const result: OwnerStoreResult = { contactsCreated: 0, contactsUpdated: 0, units: 0, links: 0, followUps: 0 };

  // ---- contacts, keyed by primary phone (merging rows for the same person)
  const byPhone = new Map<string, { name: string | null; email: string | null; alt: Set<string> }>();
  for (const r of rows) {
    const [primary, ...rest] = r.phones;
    const entry = byPhone.get(primary) ?? { name: r.name, email: r.email, alt: new Set<string>() };
    rest.forEach((p) => entry.alt.add(p));
    if (!entry.name && r.name) entry.name = r.name;
    byPhone.set(primary, entry);
  }

  const contactId = new Map<string, string>();
  for (const part of chunks([...byPhone.keys()])) {
    const { data, error } = await db
      .from('contacts')
      .select('id, phone_normalized, contact_type, alt_phones')
      .eq('account_id', accountId)
      .in('phone_normalized', part);
    if (error) throw error;
    for (const c of data ?? []) {
      contactId.set(c.phone_normalized as string, c.id as string);
      const entry = byPhone.get(c.phone_normalized as string)!;
      const merged = [...new Set([...((c.alt_phones as string[]) ?? []), ...entry.alt])];
      const patch: Record<string, unknown> = {};
      if (!c.contact_type) patch.contact_type = 'owner';
      if (merged.length !== ((c.alt_phones as string[]) ?? []).length) patch.alt_phones = merged;
      if (Object.keys(patch).length) {
        const { error: upErr } = await db.from('contacts').update(patch).eq('account_id', accountId).eq('id', c.id);
        if (upErr) throw upErr;
        result.contactsUpdated++;
      }
    }
    const missing = part.filter((p) => !contactId.has(p));
    if (missing.length) {
      const { data: created, error: insErr } = await db
        .from('contacts')
        .insert(
          missing.map((phone) => {
            const e = byPhone.get(phone)!;
            return compact({
              account_id: accountId,
              phone,
              name: e.name,
              email_hermes: e.email,
              contact_type: 'owner',
              alt_phones: [...e.alt],
              data_source: source,
            });
          }),
        )
        .select('id, phone_normalized');
      if (insErr) throw insErr;
      for (const c of created ?? []) contactId.set(c.phone_normalized as string, c.id as string);
      result.contactsCreated += created?.length ?? 0;
    }
  }

  // ---- units, keyed by building + unit (last row wins for each field)
  const unitKey = (b: string, u: string) => `${b.toLowerCase()}|${u.toLowerCase()}`;
  const units = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const k = unitKey(r.building, r.unitNo);
    units.set(k, {
      ...(units.get(k) ?? {}),
      ...compact({
        account_id: accountId,
        building: r.building,
        unit_no: r.unitNo,
        community: r.community,
        beds: r.beds,
        size_sqft: r.sizeSqft,
        tenancy_end_date: r.tenancyEndDate,
        current_rent: r.currentRent,
        status: r.status,
        notes: r.notes,
      }),
    });
  }
  const unitId = new Map<string, { id: string; end: string | null }>();
  for (const part of chunks([...units.values()])) {
    const { data, error } = await db
      .from('units')
      .upsert(part, { onConflict: 'account_id,building,unit_no', defaultToNull: false })
      .select('id, building, unit_no, tenancy_end_date');
    if (error) throw error;
    for (const u of data ?? []) {
      unitId.set(unitKey(u.building as string, u.unit_no as string), { id: u.id as string, end: (u.tenancy_end_date as string) ?? null });
    }
    result.units += data?.length ?? 0;
  }

  // ---- owner links
  const links = new Map<string, { account_id: string; contact_id: string; unit_id: string; role: 'owner' }>();
  for (const r of rows) {
    const c = contactId.get(r.phones[0]);
    const u = unitId.get(unitKey(r.building, r.unitNo));
    if (c && u) links.set(`${c}|${u.id}`, { account_id: accountId, contact_id: c, unit_id: u.id, role: 'owner' });
  }
  for (const part of chunks([...links.values()])) {
    const { error } = await db.from('contact_units').upsert(part, { onConflict: 'contact_id,unit_id,role', ignoreDuplicates: true });
    if (error) throw error;
    result.links += part.length;
  }

  // ---- renewal follow-ups for tenancies ending within 150 days
  const today = todayIn(timezone);
  const horizon = new Date(Date.parse(`${today}T00:00:00Z`) + 150 * 86400000).toISOString().slice(0, 10);
  const due = [...links.values()]
    .map((l) => ({ l, end: [...unitId.values()].find((u) => u.id === l.unit_id)?.end ?? null }))
    .filter((x) => x.end && x.end >= today && x.end <= horizon);
  const contactIds = [...new Set(due.map((x) => x.l.contact_id))];
  const hasOpen = new Set<string>();
  for (const part of chunks(contactIds)) {
    const { data } = await db.from('tasks').select('contact_id').eq('account_id', accountId).eq('status', 'open').in('contact_id', part);
    (data ?? []).forEach((t) => hasOpen.add(t.contact_id as string));
  }
  const tasks = due
    .filter((x) => !hasOpen.has(x.l.contact_id))
    .filter((x, i, arr) => arr.findIndex((y) => y.l.contact_id === x.l.contact_id) === i)
    .map((x) => {
      const cb = computeCallback({ kind: 'tenancy_end', tenancyEndDate: x.end! }, today, DEFAULT_CALLBACK_RULES);
      return {
        account_id: accountId,
        contact_id: x.l.contact_id,
        unit_id: x.l.unit_id,
        type: 'call',
        source: 'rule',
        priority: cb.overdue ? 1 : 2,
        title: 'Owner call: tenancy ending',
        reason: cb.reason,
        due_at: localToUtcIso(cb.date, cb.time, timezone),
      };
    });
  for (const part of chunks(tasks)) {
    const { error } = await db.from('tasks').insert(part);
    if (error) throw error;
    result.followUps += part.length;
  }

  await logActivity(db, accountId, { actor: 'user', action: 'owners.imported', payload: { source, rows: rows.length, ...result }, result: 'ok' });
  return result;
}
