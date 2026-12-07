// ============================================================
// Google Calendar, both ways.
//
// The CRM gets its own "Hermes CRM" calendar in Imran's Google account
// (scope calendar.app.created: it can only change calendars it made,
// never his main one; calendar.readonly lets the CRM's Calendar page
// show the rest of his day). Every open to-do with a due time becomes
// an event there with a reminder. Finishing or cancelling a to-do
// removes its event. Moving an event in Google moves the to-do; deleting
// it in Google marks the to-do done.
//
// Sync runs on the reader's 10-minute tick, after to-do changes in the
// CRM, and from the "Sync now" button.
// ============================================================

import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

export const GOOGLE_SCOPES = 'openid email https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.readonly';
export const CALENDAR_NAME = 'Hermes CRM';
const API = 'https://www.googleapis.com/calendar/v3';
const WINDOW_BACK_MS = 14 * 86400_000;
const WINDOW_AHEAD_MS = 180 * 86400_000;
const MINUTES: Record<string, number> = { call: 15, callback: 15, viewing: 60, paperwork: 30 };

export class GoogleAuthLost extends Error {}

export function googleConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

function clientId() { return (process.env.GOOGLE_CLIENT_ID ?? '').trim(); }
function clientSecret() { return (process.env.GOOGLE_CLIENT_SECRET ?? '').trim(); }

export function googleAuthUrl(state: string, redirectUri: string): string {
  const q = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

/** Email from a Google id_token (already trusted: it came straight from Google's token endpoint over TLS). */
export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')) as { email?: string };
    return payload.email ?? null;
  } catch {
    return null;
  }
}

export async function exchangeCode(code: string, redirectUri: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  const j = (await res.json()) as { refresh_token?: string; access_token?: string; id_token?: string; error?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google sign-in failed: ${j.error ?? res.status}`);
  return j;
}

export async function accessTokenFrom(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: clientId(), client_secret: clientSecret(), grant_type: 'refresh_token' }),
  });
  const j = (await res.json()) as { access_token?: string; error?: string };
  if (j.error === 'invalid_grant') throw new GoogleAuthLost('Google access was removed. Connect Google Calendar again.');
  if (!res.ok || !j.access_token) throw new Error(`Google token refresh failed: ${j.error ?? res.status}`);
  return j.access_token;
}

export async function revokeToken(token: string): Promise<void> {
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => undefined);
}

async function gapi<T>(access: string, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${access}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new GoogleAuthLost('Google access was removed. Connect Google Calendar again.');
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : {}) as T };
}

export async function createCrmCalendar(access: string, timeZone: string): Promise<string> {
  const r = await gapi<{ id?: string }>(access, 'POST', '/calendars', { summary: CALENDAR_NAME, timeZone, description: 'Follow-ups and to-dos from your WhatsApp CRM.' });
  if (!r.data.id) throw new Error(`Could not create the calendar (${r.status})`);
  return r.data.id;
}

// ------------------------------------------------------------
// Pure: what a task looks like as an event, and its fingerprint.
// ------------------------------------------------------------

export interface SyncTask {
  id: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  due_at: string;
  priority: number;
  type: string;
  status: string;
  gcal_event_id: string | null;
  gcal_hash: string | null;
  /** Set on "Check deal" questions, which stay off the calendar. */
  deal_id?: string | null;
  contact: { name: string | null; phone: string | null } | null;
}

export function taskToEvent(t: SyncTask, appUrl: string, timeZone: string) {
  const who = t.contact?.name || t.contact?.phone || null;
  const summary = `${t.priority === 1 ? '❗ ' : ''}${t.title}${who && !t.title.includes(who) ? ` (${who})` : ''}`;
  const phone = (t.contact?.phone ?? '').replace(/\D/g, '');
  const description = [
    t.reason,
    t.draft_message ? `Draft:\n${t.draft_message}` : null,
    phone ? `WhatsApp: https://wa.me/${phone}` : null,
    `Open in the CRM: ${appUrl}/todo`,
  ].filter(Boolean).join('\n\n');
  const start = new Date(t.due_at);
  const end = new Date(start.getTime() + (MINUTES[t.type] ?? 15) * 60_000);
  return {
    summary,
    description,
    start: { dateTime: start.toISOString(), timeZone },
    end: { dateTime: end.toISOString(), timeZone },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 0 }] },
    extendedProperties: { private: { task_id: t.id } },
    source: { title: 'Hermes CRM', url: `${appUrl}/todo` },
  };
}

export function eventHash(event: ReturnType<typeof taskToEvent>): string {
  return createHash('sha256').update(JSON.stringify(event)).digest('hex').slice(0, 32);
}

export function inWindow(dueAt: string, now: Date): boolean {
  const t = Date.parse(dueAt);
  return t >= now.getTime() - WINDOW_BACK_MS && t <= now.getTime() + WINDOW_AHEAD_MS;
}

/** Pure: what to do with a task on push. */
export function pushAction(t: SyncTask, hash: string, now: Date): 'create' | 'update' | 'delete' | 'none' {
  const wanted = t.status === 'open' && inWindow(t.due_at, now) && !(t.deal_id && t.title.startsWith('Check deal:'));
  if (!wanted) return t.gcal_event_id ? 'delete' : 'none';
  if (!t.gcal_event_id) return 'create';
  return t.gcal_hash === hash ? 'none' : 'update';
}

// ------------------------------------------------------------
// The sync
// ------------------------------------------------------------

interface Link {
  account_id: string;
  refresh_token: string;
  calendar_id: string;
  sync_token: string | null;
}

interface GEvent {
  id: string;
  status?: string;
  start?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: { task_id?: string } };
}

const SELECT = 'id, title, reason, draft_message, due_at, priority, type, status, gcal_event_id, gcal_hash, deal_id, contact:contacts(name, phone)';

export async function syncCalendar(db: SupabaseClient, accountId: string, now = new Date()): Promise<{ pushed: number; pulled: number } | null> {
  const { data: link } = await db.from('google_calendar_links').select('account_id, refresh_token, calendar_id, sync_token').eq('account_id', accountId).maybeSingle();
  if (!link || !googleConfigured()) return null;
  const l = link as Link;
  try {
    const access = await accessTokenFrom(decrypt(l.refresh_token));
    const { data: s } = await db.from('assistant_settings').select('timezone').eq('account_id', accountId).maybeSingle();
    const tz = (s?.timezone as string | undefined) ?? 'Asia/Dubai';
    const appUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? '').replace(/\/+$/, '') || 'https://hermes-crm-seven.vercel.app';
    const cal = encodeURIComponent(l.calendar_id);

    // Pull first, so a move made in Google isn't overwritten by the push.
    let pulled = 0;
    let pageToken: string | undefined;
    let syncToken = l.sync_token;
    let nextSync: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ showDeleted: 'true', maxResults: '250' });
      if (syncToken) q.set('syncToken', syncToken);
      else q.set('timeMin', new Date(now.getTime() - WINDOW_BACK_MS).toISOString());
      if (pageToken) q.set('pageToken', pageToken);
      const r = await gapi<{ items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string }>(access, 'GET', `/calendars/${cal}/events?${q}`);
      if (r.status === 410) { syncToken = null; pageToken = undefined; continue; }
      if (r.status === 404) throw new GoogleAuthLost('The Hermes CRM calendar was deleted in Google. Connect Google Calendar again.');
      if (r.status >= 400) throw new Error(`Google calendar read failed (${r.status})`);
      for (const ev of r.data.items ?? []) {
        const taskId = ev.extendedProperties?.private?.task_id;
        if (!taskId || !syncToken) continue; // first full read only learns the sync point
        const { data: row } = await db.from('tasks').select(SELECT).eq('account_id', accountId).eq('id', taskId).maybeSingle();
        const task = row as unknown as SyncTask | null;
        if (!task || task.gcal_event_id !== ev.id) continue;
        // Changed in the CRM since the last push? Then the CRM wins and the push below updates Google.
        if (eventHash(taskToEvent(task, appUrl, tz)) !== task.gcal_hash) continue;
        if (ev.status === 'cancelled') {
          if (task.status === 'open') {
            await db.from('tasks').update({ status: 'done', completed_at: now.toISOString(), gcal_event_id: null, gcal_hash: null }).eq('id', task.id);
            pulled++;
          }
          continue;
        }
        const start = ev.start?.dateTime;
        if (task.status === 'open' && start && Math.abs(Date.parse(start) - Date.parse(task.due_at)) > 60_000) {
          const moved = { ...task, due_at: new Date(start).toISOString() };
          await db.from('tasks').update({ due_at: moved.due_at, gcal_hash: eventHash(taskToEvent(moved, appUrl, tz)) }).eq('id', task.id);
          pulled++;
        }
      }
      pageToken = r.data.nextPageToken;
      nextSync = r.data.nextSyncToken ?? nextSync;
      if (!pageToken) break;
    }

    // Push.
    const [{ data: open }, { data: closed }] = await Promise.all([
      db.from('tasks').select(SELECT).eq('account_id', accountId).eq('status', 'open')
        .gte('due_at', new Date(now.getTime() - WINDOW_BACK_MS).toISOString())
        .lte('due_at', new Date(now.getTime() + WINDOW_AHEAD_MS).toISOString()).limit(1000),
      db.from('tasks').select(SELECT).eq('account_id', accountId).not('gcal_event_id', 'is', null).limit(1000),
    ]);
    const seen = new Set<string>();
    let pushed = 0;
    for (const t of [...((open ?? []) as unknown as SyncTask[]), ...((closed ?? []) as unknown as SyncTask[])]) {
      if (seen.has(t.id)) continue;
      seen.add(t.id);
      const event = taskToEvent(t, appUrl, tz);
      const hash = eventHash(event);
      const action = pushAction(t, hash, now);
      if (action === 'none') continue;
      if (action === 'delete') {
        const r = await gapi(access, 'DELETE', `/calendars/${cal}/events/${encodeURIComponent(t.gcal_event_id!)}`);
        if (r.status < 300 || r.status === 404 || r.status === 410) {
          await db.from('tasks').update({ gcal_event_id: null, gcal_hash: null }).eq('id', t.id);
          pushed++;
        }
        continue;
      }
      if (action === 'update') {
        const r = await gapi<{ id?: string }>(access, 'PUT', `/calendars/${cal}/events/${encodeURIComponent(t.gcal_event_id!)}`, event);
        if (r.status < 300) {
          await db.from('tasks').update({ gcal_hash: hash }).eq('id', t.id);
          pushed++;
          continue;
        }
        if (r.status !== 404 && r.status !== 410) continue;
        // The event is gone from Google: create it again below.
      }
      const r = await gapi<{ id?: string }>(access, 'POST', `/calendars/${cal}/events`, event);
      if (r.data.id) {
        await db.from('tasks').update({ gcal_event_id: r.data.id, gcal_hash: hash }).eq('id', t.id);
        pushed++;
      }
    }

    await db.from('google_calendar_links').update({
      sync_token: nextSync ?? syncToken, last_sync_at: now.toISOString(), last_error: null,
    }).eq('account_id', accountId);
    return { pushed, pulled };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await db.from('google_calendar_links').update({ last_error: msg.slice(0, 300) }).eq('account_id', accountId);
    if (err instanceof GoogleAuthLost) return null;
    throw err;
  }
}

export async function saveLink(
  db: SupabaseClient,
  accountId: string,
  r: { refreshToken: string; email: string | null; calendarId: string; userId: string | null },
) {
  const { error } = await db.from('google_calendar_links').upsert({
    account_id: accountId, refresh_token: encrypt(r.refreshToken), google_email: r.email,
    calendar_id: r.calendarId, sync_token: null, connected_by: r.userId,
    connected_at: new Date().toISOString(), last_error: null,
  }, { onConflict: 'account_id' });
  if (error) throw new Error('Could not save the Google connection');
}

// ------------------------------------------------------------
// Reading his whole day for the CRM's Calendar page
// ------------------------------------------------------------

export interface DayEvent {
  id: string;
  calendar: string;
  color: string | null;
  crm: boolean;
  task_id: string | null;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location: string | null;
  link: string | null;
}

interface GListEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: { task_id?: string } };
}

/** Pure: Google's event shape to ours. All-day events keep their date. */
export function toDayEvent(ev: GListEvent, cal: { id: string; name: string; color: string | null; crm: boolean }): DayEvent | null {
  if (ev.status === 'cancelled') return null;
  const allDay = Boolean(ev.start?.date && !ev.start?.dateTime);
  const start = ev.start?.dateTime ?? ev.start?.date;
  const end = ev.end?.dateTime ?? ev.end?.date ?? start;
  if (!start || !end) return null;
  return {
    id: `${cal.id}:${ev.id}`,
    calendar: cal.name,
    color: cal.color,
    crm: cal.crm,
    task_id: ev.extendedProperties?.private?.task_id ?? null,
    title: ev.summary || '(no title)',
    start,
    end,
    all_day: allDay,
    location: ev.location ?? null,
    link: ev.htmlLink ?? null,
  };
}

export async function loadDayEvents(db: SupabaseClient, accountId: string, from: Date, to: Date): Promise<{ connected: boolean; events: DayEvent[]; error?: string }> {
  const { data: link } = await db.from('google_calendar_links').select('refresh_token, calendar_id').eq('account_id', accountId).maybeSingle();
  if (!link || !googleConfigured()) return { connected: false, events: [] };
  try {
    const access = await accessTokenFrom(decrypt(link.refresh_token as string));
    const list = await gapi<{ items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; selected?: boolean; hidden?: boolean }[] }>(
      access, 'GET', '/users/me/calendarList?minAccessRole=reader&maxResults=50');
    const cals = (list.data.items ?? []).filter((c) => c.id === link.calendar_id || (c.selected && !c.hidden)).slice(0, 15);
    const results = await Promise.all(cals.map(async (c) => {
      const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
      const r = await gapi<{ items?: GListEvent[] }>(access, 'GET', `/calendars/${encodeURIComponent(c.id)}/events?${q}`);
      const meta = { id: c.id, name: c.summaryOverride || c.summary || 'Calendar', color: c.backgroundColor ?? null, crm: c.id === link.calendar_id };
      return (r.data.items ?? []).map((e) => toDayEvent(e, meta)).filter((e): e is DayEvent => e !== null);
    }));
    const events = results.flat().sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return { connected: true, events };
  } catch (err) {
    return { connected: true, events: [], error: err instanceof Error ? err.message : 'Could not read Google Calendar' };
  }
}
