'use client';

// ============================================================
// Calendar: his week in one place. CRM follow-ups and to-dos (with
// Done / +1 day right here) next to everything in his Google Calendar
// (meetings, viewings, personal). Google Calendar is connected once
// from here; after that to-dos sync both ways on their own.
// ============================================================

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { CalendarDays, Check, ChevronLeft, ChevronRight, ExternalLink, Loader2, MapPin, RefreshCw, Unplug } from 'lucide-react';

interface Status {
  available: boolean;
  connected: boolean;
  google_email?: string | null;
  last_sync_at?: string | null;
  last_error?: string | null;
}

interface GEvent {
  id: string;
  calendar: string;
  color: string | null;
  crm: boolean;
  title: string;
  start: string;
  end: string;
  all_day: boolean;
  location: string | null;
  link: string | null;
}

interface Task {
  id: string;
  title: string;
  reason: string | null;
  due_at: string;
  priority: number;
  type: string;
  contact: { id: string; name: string | null; phone: string | null } | null;
}

type Item =
  | { kind: 'task'; at: number; task: Task }
  | { kind: 'event'; at: number; event: GEvent };

const DAY = 86400_000;

function dayKey(ms: number, tz: string) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
}

/** Midnight (in tz) of the day containing ms, as a UTC timestamp. */
function startOfDay(ms: number, tz: string) {
  const local = new Date(new Date(ms).toLocaleString('en-US', { timeZone: tz }));
  const offset = local.getTime() - ms;
  local.setHours(0, 0, 0, 0);
  return local.getTime() - offset;
}

export default function CalendarPageWrapper() {
  return (
    <Suspense>
      <CalendarPage />
    </Suspense>
  );
}

function CalendarPage() {
  const t = useTranslations('Calendar');
  const supabase = createClient();
  const params = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [tz, setTz] = useState('Asia/Dubai');
  const [weekStart, setWeekStart] = useState<number | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<GEvent[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [now, setNow] = useState(0);

  // Google's answer after connecting.
  useEffect(() => {
    const g = params.get('google');
    if (!g) return;
    if (g === 'connected') toast.success(t('flash.connected'));
    else toast.error(t(`flash.${['cancelled', 'expired', 'no_offline', 'missing_permission', 'not_set_up'].includes(g) ? g : 'failed'}`));
    window.history.replaceState(null, '', '/calendar');
  }, [params, t]);

  const loadStatus = useCallback(async () => {
    const r = await fetch('/api/google/calendar');
    if (r.ok) setStatus((await r.json()) as Status);
  }, []);

  const load = useCallback(async (from: number) => {
    setLoading(true);
    const to = from + 7 * DAY;
    const [{ data }, gRes] = await Promise.all([
      supabase
        .from('tasks')
        .select('id, title, reason, due_at, priority, type, contact:contacts(id, name, phone)')
        .eq('status', 'open')
        .gte('due_at', new Date(from).toISOString())
        .lt('due_at', new Date(to).toISOString())
        .order('due_at')
        .limit(500),
      fetch(`/api/google/calendar/events?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`),
    ]);
    setTasks((data ?? []) as unknown as Task[]);
    if (gRes.ok) {
      const g = (await gRes.json()) as { events: GEvent[]; error?: string };
      setEvents(g.events.filter((e) => !e.crm)); // CRM events are the to-dos, shown from the CRM itself
      setReadError(g.error ?? null);
    }
    setNow(Date.now());
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const first = setTimeout(async () => {
      const { data: s } = await supabase.from('assistant_settings').select('timezone').maybeSingle();
      const zone = (s?.timezone as string | undefined) ?? 'Asia/Dubai';
      setTz(zone);
      setWeekStart(startOfDay(Date.now(), zone));
      void loadStatus();
    }, 0);
    return () => clearTimeout(first);
  }, [supabase, loadStatus]);

  useEffect(() => {
    if (weekStart === null) return;
    const id = setTimeout(() => void load(weekStart), 0);
    return () => clearTimeout(id);
  }, [weekStart, load, status?.connected]);

  const days = useMemo(() => {
    if (weekStart === null) return [];
    const byDay = new Map<string, Item[]>();
    for (let i = 0; i < 7; i++) byDay.set(dayKey(weekStart + i * DAY + DAY / 2, tz), []);
    for (const task of tasks) byDay.get(dayKey(Date.parse(task.due_at), tz))?.push({ kind: 'task', at: Date.parse(task.due_at), task });
    for (const event of events) {
      const at = event.all_day ? Date.parse(`${event.start}T00:00:00Z`) : Date.parse(event.start);
      const key = event.all_day ? event.start : dayKey(at, tz);
      byDay.get(key)?.push({ kind: 'event', at: event.all_day ? 0 : at, event });
    }
    return [...byDay.entries()].map(([key, items]) => ({ key, items: items.sort((a, b) => a.at - b.at) }));
  }, [weekStart, tasks, events, tz]);

  const kick = () => void fetch('/api/google/calendar/sync', { method: 'POST' }).catch(() => undefined);

  async function done(task: Task) {
    setBusy(task.id);
    const { error } = await supabase.from('tasks').update({ status: 'done', completed_at: new Date().toISOString() }).eq('id', task.id);
    setBusy(null);
    if (error) return toast.error(t('failed'));
    setTasks((x) => x.filter((y) => y.id !== task.id));
    kick();
  }

  async function snooze(task: Task) {
    setBusy(task.id);
    const due = new Date(Date.parse(task.due_at) + DAY).toISOString();
    const { error } = await supabase.from('tasks').update({ due_at: due }).eq('id', task.id);
    setBusy(null);
    if (error) return toast.error(t('failed'));
    setTasks((x) => x.filter((y) => y.id !== task.id || Date.parse(due) < (weekStart ?? 0) + 7 * DAY).map((y) => (y.id === task.id ? { ...y, due_at: due } : y)));
    kick();
  }

  async function syncNow() {
    setSyncing(true);
    const r = await fetch('/api/google/calendar/sync', { method: 'POST' });
    setSyncing(false);
    await loadStatus();
    if (!r.ok) return toast.error(t('syncFailed'));
    toast.success(t('synced'));
    if (weekStart !== null) void load(weekStart);
  }

  async function disconnect() {
    if (!window.confirm(t('disconnectConfirm'))) return;
    const r = await fetch('/api/google/calendar', { method: 'DELETE' });
    if (!r.ok) return toast.error(t('failed'));
    toast.success(t('disconnected'));
    await loadStatus();
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const dayLabel = (key: string) =>
    new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const todayKey = now ? dayKey(now, tz) : '';

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {status?.connected && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {t('connectedAs', { email: status.google_email ?? 'Google' })}
            </span>
            <Button size="sm" variant="outline" disabled={syncing} onClick={() => void syncNow()}>
              <RefreshCw className={`mr-1 h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} /> {t('syncNow')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void disconnect()}>
              <Unplug className="mr-1 h-3.5 w-3.5" /> {t('disconnect')}
            </Button>
          </div>
        )}
      </div>

      {status && !status.connected && (
        <div className="space-y-3 rounded-md border p-4">
          <div className="flex items-center gap-2 font-medium">
            <CalendarDays className="h-4 w-4" /> {t('connectTitle')}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>{t('connectPoint1')}</li>
            <li>{t('connectPoint2')}</li>
            <li>{t('connectPoint3')}</li>
          </ul>
          {status.available ? (
            <a href="/api/google/calendar/connect" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground hover:opacity-90">
              {t('connect')}
            </a>
          ) : (
            <p className="text-sm text-amber-700 dark:text-amber-400">{t('notSetUp')}</p>
          )}
        </div>
      )}

      {status?.connected && (status.last_error || readError) && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
          {t('problem', { error: status.last_error ?? readError ?? '' })}{' '}
          <a href="/api/google/calendar/connect" className="underline">{t('reconnect')}</a>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" aria-label={t('prevWeek')} onClick={() => setWeekStart((w) => (w ?? 0) - 7 * DAY)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button size="sm" variant="outline" onClick={() => setWeekStart(startOfDay(Date.now(), tz))}>{t('today')}</Button>
        <Button size="sm" variant="outline" aria-label={t('nextWeek')} onClick={() => setWeekStart((w) => (w ?? 0) + 7 * DAY)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>

      <div className="space-y-4">
        {days.map(({ key, items }) => (
          <section key={key} className="rounded-md border">
            <h2 className={`border-b px-4 py-2 text-sm font-medium ${key === todayKey ? 'bg-primary/5 text-primary' : ''}`}>
              {dayLabel(key)} {key === todayKey && <span className="ml-1 text-xs">· {t('todayTag')}</span>}
            </h2>
            {items.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">{t('nothing')}</p>
            ) : (
              <ul className="divide-y">
                {items.map((item) =>
                  item.kind === 'task' ? (
                    <li key={`t-${item.task.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                      <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground">{time(item.task.due_at)}</span>
                      <span className="h-2 w-2 shrink-0 rounded-full bg-primary" />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">
                          {item.task.priority === 1 && '❗ '}
                          {item.task.title}
                          {item.task.contact?.name && !item.task.title.includes(item.task.contact.name) && (
                            <span className="text-muted-foreground"> · {item.task.contact.name}</span>
                          )}
                        </div>
                        {item.task.reason && <div className="truncate text-xs text-muted-foreground">{item.task.reason}</div>}
                      </div>
                      <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">{t('crmTag')}</span>
                      {item.task.contact?.id && (
                        <Link href={`/contacts?contact=${item.task.contact.id}`} className="text-xs text-muted-foreground underline">
                          {t('open')}
                        </Link>
                      )}
                      <Button size="sm" variant="outline" disabled={busy === item.task.id} onClick={() => void snooze(item.task)}>{t('plus1d')}</Button>
                      <Button size="sm" disabled={busy === item.task.id} onClick={() => void done(item.task)}>
                        <Check className="mr-1 h-3.5 w-3.5" /> {t('done')}
                      </Button>
                    </li>
                  ) : (
                    <li key={`e-${item.event.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                      <span className="w-12 shrink-0 text-sm tabular-nums text-muted-foreground">
                        {item.event.all_day ? t('allDay') : time(item.event.start)}
                      </span>
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: item.event.color ?? '#94a3b8' }} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm">{item.event.title}</div>
                        <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                          {!item.event.all_day && <span>{time(item.event.start)}–{time(item.event.end)}</span>}
                          <span>{item.event.calendar}</span>
                          {item.event.location && (
                            <span className="inline-flex items-center gap-0.5"><MapPin className="h-3 w-3" />{item.event.location}</span>
                          )}
                        </div>
                      </div>
                      {item.event.link && (
                        <a href={item.event.link} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground" aria-label={t('openInGoogle')}>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </li>
                  ),
                )}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
