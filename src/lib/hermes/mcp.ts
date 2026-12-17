// ============================================================
// Hermes over MCP: an outside AI (Grok, Claude…) with a key can look
// things up in Hermes and send WhatsApp messages as Imran, through the
// same protected path Hermes uses (reader on his Mac, people who have
// messaged him only, never do-not-contact, 20/hour and 60/day, human
// pace; White & Co only when someone asks which company he's with). Plain
// JSON-RPC over HTTP (MCP "streamable HTTP", stateless, JSON replies).
// ============================================================

import { createHash, randomBytes } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { agentSend } from './agent-send';
import { logActivity } from './tasks';
import { layoutOf, loadTowers, matchTower, normTower } from './towers';
import { ManualSendError } from './reply-outbox';
import { loadBoard, waitLabel } from './board';
import { markPaid, patchDeal, type DealPatch } from './board-actions';
import { addLeads, loadOutreachDay, type LeadInput } from './outreach';

export const PROTOCOL = '2025-06-18';

export function newKey(): { key: string; hash: string; prefix: string } {
  const key = `hk_${randomBytes(24).toString('base64url')}`;
  return { key, hash: hashKey(key), prefix: key.slice(0, 7) };
}
export const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

type Args = Record<string, unknown>;
const str = (a: Args, k: string) => (typeof a[k] === 'string' ? (a[k] as string).trim() : '');
const num = (a: Args, k: string, d: number, max: number) => {
  const n = Number(a[k]);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : d;
};
const clean = (s: string) => s.replace(/[%_,()]/g, ' ').trim();

export const TOOLS = [
  { name: 'today', description: "Imran's open jobs that are due now or today, most important first: who, what to do, why, and Hermes's draft reply.", inputSchema: { type: 'object', properties: {} } },
  { name: 'promises', description: 'Everything Imran told someone he would do and has not done yet, with when it is due.', inputSchema: { type: 'object', properties: {} } },
  { name: 'find_contacts', description: 'Find people by name or phone: their type (tenant, owner, agent…), what they want, and when they last messaged.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Name or part of a phone number' } }, required: ['query'] } },
  { name: 'read_chat', description: "Read the latest WhatsApp messages with one person (name or phone). 'them' is the contact, 'Imran' is him.", inputSchema: { type: 'object', properties: { contact: { type: 'string', description: 'Name or phone' }, limit: { type: 'number', description: 'Messages, default 30, max 100' } }, required: ['contact'] } },
  { name: 'search_messages', description: 'Search all WhatsApp chats for words (a building, a unit, a name, a price).', inputSchema: { type: 'object', properties: { query: { type: 'string' }, days: { type: 'number', description: 'How far back, default 30, max 365' } }, required: ['query'] } },
  { name: 'pipeline', description: 'Open deals: stage, value, unit, tenant/buyer and owner, and the next job. Optional stage filter (e.g. Viewing, Offer, Agreed).', inputSchema: { type: 'object', properties: { stage: { type: 'string' } } } },
  { name: 'listings', description: 'Units Hermes has picked up, by area, tower and bedrooms, with rent or price and who sent them. All filters optional.', inputSchema: { type: 'object', properties: { area: { type: 'string', description: 'e.g. Downtown Dubai, La Mer, Mina Rashid & Maritime City' }, tower: { type: 'string' }, beds: { type: 'number' }, include_let: { type: 'boolean' } } } },
  { name: 'send_message', description: "Send a WhatsApp message as Imran (name or phone). Works for new numbers too (outreach): first messages to new numbers are capped at 10 an hour and 30 a day and go out 2–5 minutes apart. It goes out through his phone at a human pace. Write as Imran: short, warm, professional. Don't name White & Co unless they asked which company he works for; then set company_question true. Confirm the exact text with Imran before sending.", inputSchema: { type: 'object', properties: { contact: { type: 'string', description: 'Name, or phone number (any format) for someone new' }, name: { type: 'string', description: 'Their name, for a new number' }, text: { type: 'string', description: 'The message, exactly as it should go out' }, company_question: { type: 'boolean', description: 'True only when this replies to them asking which company Imran works for' } }, required: ['contact', 'text'] } },
  { name: 'mark_job_done', description: "Tick off one of Imran's open jobs for a person once it's handled (e.g. after sending the reply). Give the person and words from the job title.", inputSchema: { type: 'object', properties: { contact: { type: 'string' }, job: { type: 'string', description: 'Words from the job title' } }, required: ['contact', 'job'] } },
  { name: 'add_listings', description: "Add or update Imran's listings in Hermes: his LIVE listings on the portals (Bayut, Property Finder, Dubizzle, company CRM) and his POCKET listings (his, not advertised). Matched to what Hermes already has by building/tower + unit number (owner names are not needed and are never shared). Up to 100 at a time.", inputSchema: { type: 'object', properties: { listings: { type: 'array', items: { type: 'object', properties: {
    building: { type: 'string', description: 'Tower or building, e.g. Burj Crown, St. Regis Residences' },
    unit: { type: 'string', description: 'Unit number, e.g. 3007' },
    kind: { type: 'string', enum: ['live', 'pocket'] },
    purpose: { type: 'string', enum: ['rent', 'sale'] },
    price: { type: 'number', description: 'Yearly rent (rent) or price (sale), AED' },
    beds: { type: 'number', description: '0 for studio' },
    sqft: { type: 'number' },
    furnished: { type: 'boolean' },
    ref: { type: 'string', description: 'Listing reference / permit number' },
    url: { type: 'string', description: 'Portal link' },
  }, required: ['building', 'unit', 'kind'] } } }, required: ['listings'] } },
  { name: 'jobs_for', description: 'Open jobs for one person (name or phone).', inputSchema: { type: 'object', properties: { contact: { type: 'string' } }, required: ['contact'] } },
  { name: 'money_board', description: "Imran's Money Board: cash received this month vs target, weighted pipeline (never cash), replies owed, outreach done, and Reply Now (who is waiting on him, most commission first). Use this first thing each day.", inputSchema: { type: 'object', properties: {} } },
  { name: 'update_deal', description: "Change a person's open deal: stage (viewing, offer, agreed, or a stage name like 'Contract & Ejari' or 'Lost'), est_commission (AED override, null = normal rule), next_action, salesforce_enquiry_id (E-123456).", inputSchema: { type: 'object', properties: { contact: { type: 'string', description: 'Name or phone' }, stage: { type: 'string' }, est_commission: { type: ['number', 'null'] }, next_action: { type: 'string' }, salesforce_enquiry_id: { type: 'string' } }, required: ['contact'] } },
  { name: 'mark_paid', description: 'Money received on a deal: moves it to Paid and adds it to cash this month. Only when Imran says the money is in.', inputSchema: { type: 'object', properties: { contact: { type: 'string', description: 'Name or phone' }, amount_received: { type: 'number', description: 'AED' }, date: { type: 'string', description: 'YYYY-MM-DD, default today' } }, required: ['contact', 'amount_received'] } },
  { name: 'outreach_today', description: "Today's owner outreach batch: each owner, the drafted first message and its status (pending / approved / sent / replied / skipped). Imran approves each one in Hermes; nothing is sent from here.", inputSchema: { type: 'object', properties: {} } },
  { name: 'add_outreach_owners', description: "Add owners from the cold-call sheet to the outreach pool (up to 200 at a time). category: regis_crown (St Regis / Burj Crown owners), expired (listing expired), renewal (tenancy ending; give renewal_date YYYY-MM-DD), revival (old database owner). Matched on the last 9 digits, so re-adding updates.", inputSchema: { type: 'object', properties: { owners: { type: 'array', items: { type: 'object', properties: { phone: { type: 'string' }, name: { type: 'string' }, category: { type: 'string', enum: ['regis_crown', 'expired', 'renewal', 'revival'] }, building: { type: 'string' }, unit: { type: 'string' }, note: { type: 'string' }, renewal_date: { type: 'string' } }, required: ['phone', 'category'] } } }, required: ['owners'] } },
] as const;

async function findContact(db: SupabaseClient, accountId: string, q: string) {
  const digits = q.replace(/\D/g, '');
  let query = db.from('contacts').select('id, name, phone, contact_type, temperature, lead_info, ai_summary').eq('account_id', accountId);
  // A full number in any format (+971 / 00971 / 05x) matches on its last 9 digits.
  query = digits.length >= 9 ? query.eq('phone9', digits.slice(-9)) : digits.length >= 6 ? query.ilike('phone', `%${digits}%`) : query.ilike('name', `%${clean(q)}%`);
  const { data } = await query.order('updated_at', { ascending: false }).limit(10);
  const found = (data ?? []) as Array<{ id: string }>;
  // Prefer the one you actually chat with (duplicates without a chat come last).
  if (found.length > 1) {
    const { data: convs } = await db.from('conversations').select('contact_id, last_message_at').eq('account_id', accountId).in('contact_id', found.map((c) => c.id));
    const last = new Map((convs ?? []).map((c) => [c.contact_id as string, (c.last_message_at as string | null) ?? '']));
    found.sort((a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? '') || Number(last.has(b.id)) - Number(last.has(a.id)));
  }
  return found.slice(0, 5) as Array<{ id: string; name: string | null; phone: string; contact_type: string | null; temperature: string | null; lead_info: Record<string, unknown> | null; ai_summary: string | null }>;
}

const label = (c: { name: string | null; phone: string } | null | undefined) => (c ? c.name || `+${c.phone}` : '?');

export async function runTool(db: SupabaseClient, accountId: string, name: string, a: Args): Promise<unknown> {
  const now = new Date();
  switch (name) {
    case 'today': {
      const end = new Date(now.getTime() + 24 * 3600_000).toISOString();
      const { data } = await db.from('tasks').select('title, reason, draft_message, due_at, priority, plan_key, contact:contacts(name, phone)')
        .eq('account_id', accountId).in('status', ['open', 'snoozed']).lte('due_at', end).order('priority').order('due_at').limit(40);
      return (data ?? []).map((t) => ({ who: label(t.contact as never), job: t.title, why: t.reason, draft_reply: t.draft_message, due: t.due_at, promise: String(t.plan_key ?? '').startsWith('promise|') || undefined }));
    }
    case 'promises': {
      const { data } = await db.from('tasks').select('title, reason, due_at, contact:contacts(name, phone)')
        .eq('account_id', accountId).in('status', ['open', 'snoozed']).like('plan_key', 'promise|%').order('due_at').limit(50);
      return (data ?? []).map((t) => ({ who: label(t.contact as never), promise: t.title, said: t.reason, due: t.due_at }));
    }
    case 'find_contacts': {
      const q = str(a, 'query');
      if (!q) return { error: 'query needed' };
      return (await findContact(db, accountId, q)).map((c) => ({ name: c.name, phone: c.phone, type: c.contact_type, temperature: c.temperature, wants: c.lead_info, summary: c.ai_summary }));
    }
    case 'read_chat': {
      const [c] = await findContact(db, accountId, str(a, 'contact'));
      if (!c) return { error: 'No one found by that name or number' };
      const { data: convs } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', c.id);
      const ids = (convs ?? []).map((x) => x.id as string);
      if (!ids.length) return { contact: label(c), messages: [] };
      const { data } = await db.from('messages').select('sender_type, content_text, content_type, created_at').in('conversation_id', ids)
        .order('created_at', { ascending: false }).limit(num(a, 'limit', 30, 100));
      return {
        contact: label(c), type: c.contact_type,
        messages: (data ?? []).reverse().map((m) => ({ from: m.sender_type === 'customer' ? 'them' : 'Imran', at: m.created_at, text: m.content_text ?? `[${m.content_type}]` })),
      };
    }
    case 'search_messages': {
      const q = clean(str(a, 'query'));
      if (q.length < 2) return { error: 'query needed' };
      const since = new Date(now.getTime() - num(a, 'days', 30, 365) * 86400_000).toISOString();
      const { data } = await db.from('messages').select('sender_type, content_text, created_at, conversation:conversations!inner(account_id, contact:contacts(name, phone))')
        .eq('conversation.account_id', accountId).ilike('content_text', `%${q}%`).gte('created_at', since).order('created_at', { ascending: false }).limit(30);
      return (data ?? []).map((m) => ({ who: label((m.conversation as unknown as { contact: { name: string | null; phone: string } | null })?.contact), from: m.sender_type === 'customer' ? 'them' : 'Imran', at: m.created_at, text: m.content_text }));
    }
    case 'pipeline': {
      const { data } = await db.from('deals')
        .select('title, value, currency, unit_label, contact_id, stage:pipeline_stages(name), pipeline:pipelines(name), contact:contacts!deals_contact_id_fkey(name, phone), owner:contacts!deals_counterparty_contact_id_fkey(name, phone)')
        .eq('account_id', accountId).eq('status', 'open').order('updated_at', { ascending: false }).limit(150);
      const want = str(a, 'stage').toLowerCase();
      return (data ?? [])
        .filter((d) => !want || ((d.stage as unknown as { name: string } | null)?.name ?? '').toLowerCase().includes(want))
        .map((d) => ({
          pipeline: (d.pipeline as unknown as { name: string } | null)?.name, stage: (d.stage as unknown as { name: string } | null)?.name,
          who: label(d.contact as never), owner: d.owner ? label(d.owner as never) : undefined, unit: d.unit_label, value: d.value, currency: d.currency, title: d.title,
        }));
    }
    case 'listings': {
      let q = db.from('units').select('building, unit_no, layout, beds, size_sqft, status, asking_rent, asking_price, furnished, tower:towers(name, area), source:contacts!units_source_contact_id_fkey(name, phone, contact_type)')
        .eq('account_id', accountId);
      if (a.include_let !== true) q = q.in('status', ['listed', 'vacant', 'off_plan']);
      if (typeof a.beds === 'number') q = q.eq('beds', a.beds);
      const { data } = await q.limit(500);
      const area = str(a, 'area').toLowerCase();
      const tower = str(a, 'tower').toLowerCase();
      return (data ?? []).filter((u) => {
        const t = u.tower as unknown as { name: string; area: string | null } | null;
        return (!area || (t?.area ?? '').toLowerCase().includes(area)) && (!tower || `${t?.name ?? ''} ${u.building}`.toLowerCase().includes(tower));
      }).slice(0, 100).map((u) => {
        const t = u.tower as unknown as { name: string; area: string | null } | null;
        const s = u.source as unknown as { name: string | null; phone: string; contact_type: string | null } | null;
        return { area: t?.area ?? null, tower: t?.name ?? u.building, unit: u.unit_no, layout: u.layout, beds: u.beds, sqft: u.size_sqft, status: u.status, rent: u.asking_rent, price: u.asking_price, furnished: u.furnished, sent_by: s ? `${label(s)}${s.contact_type ? ` (${s.contact_type})` : ''}` : null };
      });
    }
    case 'send_message': {
      const text = str(a, 'text');
      if (!text) return { error: 'text needed' };
      if (text.length > 2000) return { error: 'Too long for one WhatsApp message (2000 characters max)' };
      if (/white\s*(&|and)\s*(co|white)/i.test(text) && a.company_question !== true) {
        return { error: "White & Co is only named when someone asks which company Imran works for. Reword it, or if they asked, send again with company_question: true." };
      }
      const matches = await findContact(db, accountId, str(a, 'contact'));
      if (!matches.length) {
        // A new number (outreach): first contact, spaced and capped to protect his number.
        if (str(a, 'contact').replace(/\D/g, '').length < 9) return { error: 'No one found by that name. For someone new, give their phone number.' };
        try {
          const sent = await agentSend(db, accountId, { to: str(a, 'contact'), name: typeof a.name === 'string' ? a.name : null, text }, now);
          return { queued: true, to: str(a, 'contact'), first_contact: true, goes_out_at: sent.sendAfter, note: 'First message to a new number: it goes out from his phone 2–5 minutes after the previous one.', message_id: sent.messageId };
        } catch (e) {
          return { error: e instanceof ManualSendError ? e.message : `Could not send: ${(e as Error).message}` };
        }
      }
      const exact = matches.filter((c) => (c.name ?? '').toLowerCase() === str(a, 'contact').toLowerCase());
      const sameName = new Set(matches.map((c) => (c.name ?? c.phone).toLowerCase())).size === 1; // duplicates of one person
      if (matches.length > 1 && exact.length !== 1 && !sameName && str(a, 'contact').replace(/\D/g, '').length < 6) {
        return { error: 'More than one person matches. Say which one (use their number).', matches: matches.map((c) => ({ name: c.name, phone: c.phone, type: c.contact_type })) };
      }
      const c = exact.length === 1 ? exact[0] : matches[0];
      try {
        const sent = await agentSend(db, accountId, { contactId: c.id, text }, now);
        return { queued: true, to: label(c), first_contact: sent.firstContact || undefined, goes_out_at: sent.sendAfter, note: sent.firstContact ? 'First message to someone who has never replied: it goes out 2–5 minutes after the previous one.' : 'It goes out from his phone within a few minutes, at a human pace.', message_id: sent.messageId };
      } catch (e) {
        const why = e instanceof ManualSendError ? e.message : `Could not send: ${(e as Error).message}`;
        return { error: why, to: label(c), phone: c.phone };
      }
    }
    case 'mark_job_done': {
      const [c] = await findContact(db, accountId, str(a, 'contact'));
      if (!c) return { error: 'No one found by that name or number' };
      const words = str(a, 'job').toLowerCase().split(/\s+/).filter((w) => w.length > 2);
      const { data: jobs } = await db.from('tasks').select('id, title').eq('account_id', accountId).eq('contact_id', c.id).in('status', ['open', 'snoozed']);
      const hit = (jobs ?? []).map((j) => ({ j, score: words.filter((w) => String(j.title).toLowerCase().includes(w)).length })).sort((x, y) => y.score - x.score)[0];
      if (!hit || hit.score === 0) return { error: 'No open job like that for them', open_jobs: (jobs ?? []).map((j) => j.title) };
      await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() }).eq('id', hit.j.id);
      return { done: hit.j.title, for: label(c) };
    }
    case 'add_listings': {
      const items = Array.isArray(a.listings) ? (a.listings as Args[]).slice(0, 100) : [];
      if (!items.length) return { error: 'listings needed' };
      const towers = await loadTowers(db, accountId);
      const { data: have } = await db.from('units').select('id, building, unit_no, tower_id').eq('account_id', accountId).limit(5000);
      const units = (have ?? []) as Array<{ id: string; building: string; unit_no: string; tower_id: string | null }>;
      const unitKey = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
      let added = 0, updated = 0;
      const skipped: string[] = [];
      for (const l of items) {
        const building = str(l, 'building').slice(0, 120);
        const unit = str(l, 'unit').slice(0, 40);
        const kind = l.kind === 'pocket' ? 'pocket' : l.kind === 'live' ? 'live' : null;
        if (!building || !unit || !kind) { skipped.push(`${building} ${unit}`.trim() || '(blank)'); continue; }
        const tower = matchTower(building, towers);
        const match = units.find((u) => unitKey(u.unit_no) === unitKey(unit)
          && ((tower && u.tower_id === tower.id) || normTower(u.building) === normTower(building)));
        const price = typeof l.price === 'number' && l.price > 0 ? l.price : null;
        const sale = l.purpose === 'sale' || (price !== null && price > 1_000_000 && l.purpose !== 'rent');
        const facts: Record<string, unknown> = {
          listing_kind: kind,
          ...(price !== null ? (sale ? { asking_price: price } : { asking_rent: price }) : {}),
          ...(typeof l.beds === 'number' ? { beds: l.beds } : {}),
          ...(typeof l.sqft === 'number' ? { size_sqft: l.sqft } : {}),
          ...(typeof l.furnished === 'boolean' ? { furnished: l.furnished } : {}),
          ...(str(l, 'ref') ? { listing_ref: str(l, 'ref').slice(0, 60) } : {}),
          ...(/^https?:\/\//.test(str(l, 'url')) ? { portal_url: str(l, 'url').slice(0, 500) } : {}),
          ...(kind === 'live' ? { status: 'listed' } : {}),
        };
        if (match) {
          await db.from('units').update(facts).eq('id', match.id);
          updated++;
        } else {
          const { data: made } = await db.from('units').insert({
            account_id: accountId, building, unit_no: unit, status: 'listed', ...(tower ? { tower_id: tower.id } : {}),
            ...(layoutOf(unit) ? { layout: unit } : {}), notes: `Added by ${kind === 'live' ? 'live listing' : 'pocket listing'} import`, ...facts,
          }).select('id, building, unit_no, tower_id').single();
          if (made) units.push(made as never);
          added++;
        }
      }
      return { added, updated, skipped, note: 'New buildings get their area on Hermes\'s next run (within 10 minutes).' };
    }
    case 'money_board': {
      const b = await loadBoard(db, accountId, now);
      return { summary: b.summary, reply_now: b.columns.reply_now.slice(0, 30).map((c) => ({ who: c.name, type: c.contact_type, stage: c.stage, unit: c.unit, est_commission: c.est_commission, waiting: waitLabel(c.wait_hours), last_message: c.last_msg_text, next_action: c.next_action })),
        columns: Object.fromEntries(Object.entries(b.columns).map(([k, v]) => [k, v.length])) };
    }
    case 'update_deal':
    case 'mark_paid': {
      const [c] = await findContact(db, accountId, str(a, 'contact'));
      if (!c) return { error: 'No one found by that name or number' };
      const { data: deal } = await db.from('deals').select('id, title').eq('account_id', accountId).eq('contact_id', c.id).neq('status', 'lost')
        .order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (!deal) return { error: `${label(c)} has no deal` };
      try {
        if (name === 'mark_paid') {
          await markPaid(db, accountId, deal.id as string, Number(a.amount_received), typeof a.date === 'string' ? a.date : null, now);
          return { ok: true, deal: deal.title, paid: Number(a.amount_received) };
        }
        const patch: DealPatch = {};
        for (const k of ['stage', 'est_commission', 'next_action', 'salesforce_enquiry_id'] as const) if (k in a) (patch as Record<string, unknown>)[k] = a[k];
        await patchDeal(db, accountId, deal.id as string, patch);
        return { ok: true, deal: deal.title, changed: Object.keys(patch) };
      } catch (e) {
        return { error: (e as Error).message };
      }
    }
    case 'outreach_today': {
      const d = await loadOutreachDay(db, accountId, now);
      return { date: d.date, target: d.target, done: d.done, counts: d.counts, pool: d.pool, owners: d.rows.map((r) => ({ who: r.name || r.phone, kind: r.category_label, unit: [r.building, r.unit].filter(Boolean).join(' '), status: r.status, message: r.message })) };
    }
    case 'add_outreach_owners': {
      const owners = Array.isArray(a.owners) ? (a.owners as LeadInput[]).slice(0, 200) : [];
      if (!owners.length) return { error: 'owners must be a list' };
      return await addLeads(db, accountId, owners, 'grok');
    }
    case 'jobs_for': {
      const [c] = await findContact(db, accountId, str(a, 'contact'));
      if (!c) return { error: 'No one found by that name or number' };
      const { data } = await db.from('tasks').select('title, reason, draft_message, due_at').eq('account_id', accountId).eq('contact_id', c.id).in('status', ['open', 'snoozed']).order('due_at');
      return { contact: label(c), jobs: data ?? [] };
    }
  }
  return { error: `Unknown tool ${name}` };
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

/** One JSON-RPC message in, one reply out (null for notifications). */
export async function handleRpc(db: SupabaseClient, accountId: string, msg: Rpc): Promise<Record<string, unknown> | null> {
  const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id ?? null, error: { code, message } });
  if (msg.id === undefined || msg.id === null) return null; // notification (e.g. notifications/initialized)
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'hermes', version: '1.0.0' },
        instructions: "Hermes is Imran Miah's WhatsApp CRM for Dubai real estate (leasing and sales). Look up his jobs, promises, chats, deals and listings; send WhatsApp messages as him to people he already chats with, and tick off jobs, and add his live and pocket listings. Always show Imran the exact message and get his OK before send_message. Only name White & Co when someone asks which company he works for.",
      });
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS });
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
      try {
        const args = (msg.params?.arguments ?? {}) as Args;
        const out = await runTool(db, accountId, name, args);
        const err = out && typeof out === 'object' && 'error' in out ? String((out as { error: unknown }).error) : undefined;
        if (name === 'send_message' || name === 'mark_job_done' || name === 'add_listings' || err) {
          await logActivity(db, accountId, {
            actor: 'assistant', action: `ai.${name}`,
            payload: { contact: args.contact, text: typeof args.text === 'string' ? args.text.slice(0, 300) : undefined, count: Array.isArray(args.listings) ? args.listings.length : undefined },
            result: err ? undefined : 'ok', error: err,
          }).catch(() => undefined);
        }
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], isError: !!(out && typeof out === 'object' && 'error' in out) });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `Failed: ${(e as Error).message}` }], isError: true });
      }
    }
    case 'resources/list':
      return reply({ resources: [] });
    case 'prompts/list':
      return reply({ prompts: [] });
  }
  return fail(-32601, `Method not found: ${msg.method}`);
}
