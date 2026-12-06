'use client';

// ============================================================
// To-do: every open follow-up and task, by when it's due. Everything
// here also appears in his phone's calendar through the feed link
// (subscribe once; new follow-ups show up on their own).
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { CalendarPlus, Check, Loader2, ListTodo, MessageCircle } from 'lucide-react';

interface Task {
  id: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  due_at: string | null;
  priority: number;
  type: string;
  contact: { name: string | null; phone: string | null } | null;
}

/** Push the change to Google Calendar now (no-op when it isn't connected). */
function syncGoogle() {
  void fetch('/api/google/calendar/sync', { method: 'POST' }).catch(() => undefined);
}

const GROUPS = ['overdue', 'today', 'week', 'later'] as const;
type Group = (typeof GROUPS)[number];

function groupOf(due: string | null, now: number, tz: string): Group {
  if (!due) return 'later';
  const t = Date.parse(due);
  const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
  if (t < now && day(t) !== day(now)) return 'overdue';
  if (day(t) === day(now) || t < now) return 'today';
  if (t - now < 7 * 86400_000) return 'week';
  return 'later';
}

export default function TodoPage() {
  const t = useTranslations('Todo');
  const supabase = createClient();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [tz, setTz] = useState('Asia/Dubai');
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: s }] = await Promise.all([
      supabase
        .from('tasks')
        .select('id, title, reason, draft_message, due_at, priority, type, contact:contacts(name, phone)')
        .eq('status', 'open')
        .order('due_at', { ascending: true, nullsFirst: false })
        .limit(500),
      supabase.from('assistant_settings').select('calendar_token, timezone').maybeSingle(),
    ]);
    setTasks((data ?? []) as unknown as Task[]);
    setToken((s?.calendar_token as string | undefined) ?? null);
    if (s?.timezone) setTz(s.timezone as string);
    setNow(Date.now());
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  const grouped = useMemo(() => {
    const g: Record<Group, Task[]> = { overdue: [], today: [], week: [], later: [] };
    for (const task of tasks) g[groupOf(task.due_at, now, tz)].push(task);
    return g;
  }, [tasks, now, tz]);

  const feedPath = token ? `/api/hermes/calendar/${token}.ics` : null;
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const httpsFeed = feedPath ? `${origin}${feedPath}` : '';
  const webcalFeed = httpsFeed.replace(/^https?:/, 'webcal:');

  async function done(task: Task) {
    setBusy(task.id);
    const { error } = await supabase.from('tasks').update({ status: 'done', completed_at: new Date().toISOString() }).eq('id', task.id);
    setBusy(null);
    if (error) return toast.error(t('failed'));
    setTasks((x) => x.filter((y) => y.id !== task.id));
    syncGoogle();
  }

  async function snooze(task: Task, days: number) {
    setBusy(task.id);
    const base = Math.max(Date.now(), task.due_at ? Date.parse(task.due_at) : 0);
    const due = new Date(base + days * 86400_000).toISOString();
    const { error } = await supabase.from('tasks').update({ due_at: due }).eq('id', task.id);
    setBusy(null);
    if (error) return toast.error(t('failed'));
    setTasks((x) => x.map((y) => (y.id === task.id ? { ...y, due_at: due } : y)));
    syncGoogle();
  }

  const fmt = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: tz }) : t('noDate');

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="space-y-2 rounded-md border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 font-medium">
              <CalendarPlus className="h-4 w-4" /> {t('calendarTitle')}
            </div>
            <p className="text-sm text-muted-foreground">{t('calendarLink')}</p>
          </div>
          <Link href="/calendar" className="inline-flex h-8 items-center rounded-md bg-primary px-3 text-sm text-primary-foreground hover:opacity-90">
            {t('openCalendar')}
          </Link>
        </div>
        {feedPath && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">{t('otherCalendars')}</summary>
            <div className="mt-2 space-y-2">
              <p className="text-sm text-muted-foreground">{t('calendarDesc')}</p>
              <div className="flex flex-wrap gap-2">
                <a href={webcalFeed} className="inline-flex h-8 items-center rounded-md border px-3 text-sm hover:bg-muted">
                  {t('addApple')}
                </a>
              </div>
            </div>
          </details>
        )}
      </div>

      {loading ? (
        <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-muted-foreground" />
      ) : tasks.length === 0 ? (
        <div className="rounded-md border p-10 text-center text-muted-foreground">
          <ListTodo className="mx-auto mb-2 h-6 w-6" />
          {t('empty')}
        </div>
      ) : (
        GROUPS.map((g) =>
          grouped[g].length === 0 ? null : (
            <section key={g} className="space-y-2">
              <h2 className={`font-medium ${g === 'overdue' ? 'text-red-600' : ''}`}>
                {t(`group.${g}`)} <span className="text-muted-foreground">({grouped[g].length})</span>
              </h2>
              <ul className="divide-y rounded-md border">
                {grouped[g].map((task) => (
                  <li key={task.id} className="flex flex-wrap items-start gap-3 p-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        {task.priority === 1 && <span className="mr-1 text-red-600">❗</span>}
                        {task.title}
                        {task.contact?.name && !task.title.includes(task.contact.name) && (
                          <span className="text-muted-foreground"> · {task.contact.name}</span>
                        )}
                      </div>
                      {task.reason && <div className="text-sm text-muted-foreground">{task.reason}</div>}
                      <div className="text-xs text-muted-foreground">{fmt(task.due_at)}</div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {task.draft_message && (
                        <Link href="/send" className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-sm hover:bg-muted">
                          <MessageCircle className="h-3.5 w-3.5" /> {t('draft')}
                        </Link>
                      )}
                      <Button size="sm" variant="outline" disabled={busy === task.id} onClick={() => void done(task)}>
                        <Check className="mr-1 h-3.5 w-3.5" /> {t('done')}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === task.id} onClick={() => void snooze(task, 1)}>
                        {t('plus1d')}
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy === task.id} onClick={() => void snooze(task, 7)}>
                        {t('plus1w')}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ),
        )
      )}
    </div>
  );
}
