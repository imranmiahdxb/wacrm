'use client';

// ============================================================
// To-do: one card per person, most urgent first. Each card has the
// AI notes' next step, what they want, and every open action for that
// person (reply, follow-up, viewing, question), so a chat is one thread,
// not a row per message. Everything here also syncs to Google Calendar.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { AlarmClock, CalendarClock, CalendarPlus, Check, CheckCheck, HelpCircle, Loader2, ListTodo, MessageCircle, MessagesSquare, Phone, RotateCcw } from 'lucide-react';
import { DealCheck } from '@/components/hermes/deal-check';
import { loadFocusDeals, rankJobs, TODAYS, type FocusDeal } from '@/lib/hermes/focus';
import { TypePicker } from '@/components/hermes/type-picker';
import { buildCards, shortTitle, taskAttention, type Attention, type TodoCard, type TodoTask } from '@/lib/hermes/todo-cards';

type Task = TodoTask;

/** Push the change to Google Calendar now (no-op when it isn't connected). */
function syncGoogle() {
  void fetch('/api/google/calendar/sync', { method: 'POST' }).catch(() => undefined);
}

const SECTIONS: { key: string; has: Attention[] }[] = [
  { key: 'attention', has: ['needs_you', 'overdue', 'today'] },
  { key: 'week', has: ['week'] },
  { key: 'later', has: ['later'] },
];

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
        .select('id, title, reason, draft_message, due_at, priority, type, source, contact_id, deal_id, contact:contacts(id, name, phone, contact_type, temperature, ai_summary, lead_info, conversations(id))')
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

  const cards = useMemo(() => buildCards(tasks, now, tz), [tasks, now, tz]);
  const [deals, setDeals] = useState<Map<string, FocusDeal>>(new Map());
  useEffect(() => {
    void loadFocusDeals(supabase).then(setDeals).catch(() => null);
  }, [supabase, tasks]);
  // Today's 5: due now, best first by money and urgency.
  const top5 = useMemo(
    () => rankJobs(tasks.filter((x) => !x.due_at || Date.parse(x.due_at) <= now + 2 * 60_000), deals, now).slice(0, TODAYS),
    [tasks, deals, now],
  );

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
  async function doneAll(card: TodoCard) {
    setBusy(card.key);
    const ids = card.tasks.map((x) => x.id);
    const { error } = await supabase.from('tasks').update({ status: 'done', completed_at: new Date().toISOString() }).in('id', ids);
    setBusy(null);
    if (error) return toast.error(t('failed'));
    setTasks((x) => x.filter((y) => !ids.includes(y.id)));
    syncGoogle();
  }

  async function snoozeAll(card: TodoCard, days: number) {
    setBusy(card.key);
    const updates = card.tasks.map((task) => {
      const base = Math.max(Date.now(), task.due_at ? Date.parse(task.due_at) : 0);
      return { id: task.id, due: new Date(base + days * 86400_000).toISOString() };
    });
    const results = await Promise.all(updates.map((u) => supabase.from('tasks').update({ due_at: u.due }).eq('id', u.id)));
    setBusy(null);
    if (results.some((r) => r.error)) return toast.error(t('failed'));
    setTasks((x) => x.map((y) => {
      const u = updates.find((z) => z.id === y.id);
      return u ? { ...y, due_at: u.due } : y;
    }));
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

      {top5.length > 0 && (
        <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="mb-2 font-semibold">{t('todays5')}</div>
          <ol className="space-y-2">
            {top5.map((task, i) => (
              <li key={task.id} className="flex items-center gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{task.contact?.name || task.contact?.phone || ''}{task.contact ? ' · ' : ''}{task.title}</div>
                  {task.reason && <div className="truncate text-xs text-muted-foreground">{task.reason}</div>}
                </div>
                <Button size="sm" variant="outline" className="h-7 shrink-0" disabled={busy === task.id} onClick={() => void done(task)}>{t('done')}</Button>
              </li>
            ))}
          </ol>
        </div>
      )}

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
        SECTIONS.map((sec) => {
          const list = cards.filter((c) => sec.has.includes(c.attention));
          if (list.length === 0) return null;
          return (
            <section key={sec.key} className="space-y-3">
              <h2 className={`font-medium ${sec.key === 'attention' ? 'text-red-600' : ''}`}>
                {t(`section.${sec.key}`)} <span className="text-muted-foreground">({list.length})</span>
              </h2>
              <div className="grid gap-3 lg:grid-cols-2">
                {list.map((card) => (
                  <PersonCard
                    key={card.key}
                    card={card}
                    now={now}
                    tz={tz}
                    busy={busy}
                    fmt={fmt}
                    onDone={done}
                    onSnooze={snooze}
                    onDoneAll={doneAll}
                    onSnoozeAll={snoozeAll}
                    onChecked={() => void load()}
                  />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

const TYPE_ICON: Record<string, typeof Phone> = {
  approval: HelpCircle,
  whatsapp: MessageCircle,
  chase: RotateCcw,
  callback: Phone,
  call: Phone,
  viewing: CalendarClock,
  nudge: AlarmClock,
};

const BADGE: Record<Attention, string> = {
  needs_you: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  overdue: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  today: 'bg-primary/10 text-primary',
  week: 'bg-muted text-muted-foreground',
  later: 'bg-muted text-muted-foreground',
};

function PersonCard({
  card, now, tz, busy, fmt, onDone, onSnooze, onDoneAll, onSnoozeAll, onChecked,
}: {
  card: TodoCard;
  now: number;
  tz: string;
  busy: string | null;
  fmt: (iso: string | null) => string;
  onDone: (t: Task) => Promise<unknown>;
  onSnooze: (t: Task, days: number) => Promise<unknown>;
  onDoneAll: (c: TodoCard) => Promise<unknown>;
  onSnoozeAll: (c: TodoCard, days: number) => Promise<unknown>;
  onChecked: () => void;
}) {
  const t = useTranslations('Todo');
  const tn = useTranslations('ClientNotes');
  const phone = (card.phone ?? '').replace(/\D/g, '');
  const many = card.tasks.length > 1;
  return (
    <article className={`flex flex-col rounded-lg border bg-card p-4 shadow-sm ${card.attention === 'needs_you' || card.attention === 'overdue' ? 'border-l-4 border-l-red-500' : card.attention === 'today' ? 'border-l-4 border-l-primary' : ''}`}>
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto truncate font-semibold">{card.name}</h3>
        {card.contactType && (
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
            {tn(`type.${card.contactType}`)}{card.temperature ? ` · ${tn(`temp.${card.temperature}`)}` : ''}
          </span>
        )}
        <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${BADGE[card.attention]}`}>{t(`attention.${card.attention}`)}</span>
      </header>

      {(card.nextStep || card.wants) && (
        <div className="mt-2 space-y-1 text-sm">
          {card.nextStep && <p><span className="font-medium">{t('nextStep')}</span> {card.nextStep}</p>}
          {card.wants && <p className="text-xs text-muted-foreground">{card.wants}</p>}
        </div>
      )}

      <ul className="mt-3 space-y-2">
        {card.tasks.map((task) => {
          const Icon = TYPE_ICON[task.type] ?? ListTodo;
          const a = taskAttention(task, now, tz);
          return (
            <li key={task.id} className="rounded-md bg-muted/40 p-2">
              <div className="flex items-start gap-2">
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${a === 'needs_you' || a === 'overdue' ? 'text-red-600' : 'text-muted-foreground'}`} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{shortTitle(task.title, card.name, card.phone)}</div>
                  {task.reason && <div className="line-clamp-2 text-xs text-muted-foreground">{task.reason}</div>}
                  {task.draft_message && (
                    <details className="mt-1 text-xs">
                      <summary className="cursor-pointer text-primary">{t('draft')}</summary>
                      <p className="mt-1 whitespace-pre-line rounded bg-background p-2">{task.draft_message}</p>
                    </details>
                  )}
                  {task.type === 'approval' && task.title.startsWith('Who is') && task.contact_id && (
                    <div className="mt-2"><TypePicker contactId={task.contact_id} current={null} onSaved={onChecked} /></div>
                  )}
                  {task.deal_id && task.title.startsWith('Check deal:') ? <DealCheck dealId={task.deal_id} onDone={onChecked} /> : <div className="mt-1 text-[11px] text-muted-foreground">{fmt(task.due_at)}</div>}
                </div>
                {many && (
                  <div className="flex shrink-0 gap-1">
                    <Button size="sm" variant="ghost" className="h-7 px-2" aria-label={t('done')} disabled={busy === task.id} onClick={() => void onDone(task)}>
                      <Check className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy === task.id} onClick={() => void onSnooze(task, 1)}>
                      {t('plus1d')}
                    </Button>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <footer className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3">
        {card.conversationId && (
          <Link href={`/inbox?c=${card.conversationId}`} className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-sm hover:bg-muted">
            <MessagesSquare className="h-3.5 w-3.5" /> {t('openChat')}
          </Link>
        )}
        {phone && (
          <a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-sm hover:bg-muted">
            <MessageCircle className="h-3.5 w-3.5" /> {t('whatsapp')}
          </a>
        )}
        <div className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" disabled={busy === card.key} onClick={() => void onSnoozeAll(card, 1)}>{t('plus1d')}</Button>
          <Button size="sm" variant="ghost" disabled={busy === card.key} onClick={() => void onSnoozeAll(card, 7)}>{t('plus1w')}</Button>
          <Button size="sm" disabled={busy === card.key} onClick={() => void onDoneAll(card)}>
            {many ? <CheckCheck className="mr-1 h-3.5 w-3.5" /> : <Check className="mr-1 h-3.5 w-3.5" />}
            {many ? t('allDone') : t('done')}
          </Button>
        </div>
      </footer>
    </article>
  );
}
