"use client";

// ============================================================
// Today on the phone: the day as a timeline — viewings with their
// place, calls, follow-ups, move-in check-ins, and his other Google
// Calendar events. Tap a job to finish it, move it, cancel a viewing
// or open WhatsApp. Live, like the job deck.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClock, Check, Flame, MessageCircle, Phone } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { shortTitle } from "@/lib/hermes/todo-cards";
import { ScoreboardCard } from "../../scoreboard-card";

interface Task {
  id: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  due_at: string;
  type: string;
  viewing_key: string | null;
  contact: { name: string | null; phone: string | null } | null;
}
interface GEvent { id: string; title: string; start: string; end: string; all_day: boolean; location: string | null; crm: boolean; color: string | null }

const DAY_MS = 86400_000;

function dayKey(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function kindOf(t: Task): "hot" | "viewing" | "confirm" | "call" | "other" {
  if (t.title.includes("🔥")) return "hot";
  if (t.type === "viewing") return "viewing";
  if ((t.viewing_key ?? "").endsWith("|confirm")) return "confirm";
  if (t.type === "call" || t.type === "callback" || t.type === "chase") return "call";
  return "other";
}

const DOT: Record<ReturnType<typeof kindOf>, string> = {
  hot: "bg-orange-500", viewing: "bg-violet-500", confirm: "bg-violet-300", call: "bg-amber-500", other: "bg-primary",
};

export default function TodayPage() {
  const t = useTranslations("Phone");
  const supabase = useMemo(() => createClient(), []);
  const tz = "Asia/Dubai";
  const [offset, setOffset] = useState(0); // 0 today, 1 tomorrow
  const [tasks, setTasks] = useState<Task[]>([]);
  const [events, setEvents] = useState<GEvent[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; time: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(0);

  const range = useMemo(() => {
    const today = dayKey(new Date(), tz);
    const start = new Date(`${today}T00:00:00+04:00`).getTime() + offset * DAY_MS;
    return { from: new Date(start), to: new Date(start + DAY_MS) };
  }, [offset]);

  const load = useCallback(async () => {
    const [{ data }, ev] = await Promise.all([
      supabase.from("tasks").select("id, title, reason, draft_message, due_at, type, viewing_key, contact:contacts(name, phone)")
        .eq("status", "open").gte("due_at", range.from.toISOString()).lt("due_at", range.to.toISOString())
        .order("due_at", { ascending: true }).limit(200),
      fetch(`/api/google/calendar/events?from=${range.from.toISOString()}&to=${range.to.toISOString()}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    setTasks((data ?? []) as unknown as Task[]);
    setEvents(((ev?.events ?? []) as GEvent[]).filter((e) => !e.crm));
    setNow(Date.now());
    setLoading(false);
  }, [supabase, range]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const channel = supabase.channel("phone-today").on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 800);
    }).subscribe();
    return () => {
      clearTimeout(first);
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [supabase, load]);

  async function act(task: Task, body: Record<string, unknown>, ok: string) {
    const res = await fetch(`/api/hermes/tasks/${task.id}/action`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) {
      toast.error(t("failed"));
      return;
    }
    toast.success(ok);
    setOpen(null);
    setEditing(null);
    void load();
  }

  const hm = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  const items = [
    ...tasks.map((x) => ({ at: x.due_at, task: x as Task | null, ev: null as GEvent | null })),
    ...events.map((e) => ({ at: e.start, task: null as Task | null, ev: e as GEvent | null })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const viewings = tasks.filter((x) => x.type === "viewing").length;

  return (
    <div className="flex h-full flex-col" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="px-4 pb-2 pt-3">
        <div className="flex gap-2">
          {[t("today"), t("tomorrow")].map((label, i) => (
            <button key={label} type="button" onClick={() => { setOffset(i); setLoading(true); }}
              className={`h-9 rounded-full px-4 text-sm font-medium ${offset === i ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
              {label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{t("daySummary", { jobs: tasks.length, viewings })}</p>
        {offset === 0 && <div className="mt-3"><ScoreboardCard /></div>}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
        {loading ? (
          <div className="flex justify-center pt-16"><div className="h-7 w-7 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>
        ) : items.length === 0 ? (
          <p className="pt-16 text-center text-muted-foreground">{t("dayEmpty")}</p>
        ) : (
          <ol className="relative mt-1 space-y-2 border-l-2 border-muted pl-4">
            {items.map(({ at, task, ev }) => {
              const past = Date.parse(at) < now && offset === 0;
              if (ev) {
                return (
                  <li key={`e${ev.id}`} className={`relative rounded-2xl border bg-card/60 p-3 ${past ? "opacity-50" : ""}`}>
                    <span className="absolute -left-[23px] top-4 h-3 w-3 rounded-full border-2 border-background bg-sky-500" />
                    <p className="text-xs text-muted-foreground">{ev.all_day ? t("allDay") : `${hm(ev.start)}–${hm(ev.end)}`}</p>
                    <p className="font-medium">{ev.title}</p>
                    {ev.location && <p className="text-xs text-muted-foreground">{ev.location}</p>}
                  </li>
                );
              }
              const k = kindOf(task!);
              const who = task!.contact?.name || task!.contact?.phone || "";
              const digits = (task!.contact?.phone ?? "").replace(/\D/g, "");
              const wa = digits.length >= 8 ? `https://wa.me/${digits}${task!.draft_message ? `?text=${encodeURIComponent(task!.draft_message)}` : ""}` : null;
              const isOpen = open === task!.id;
              return (
                <li key={task!.id} className={`relative rounded-2xl border bg-card p-3 shadow-sm ${past ? "opacity-60" : ""} ${k === "viewing" ? "border-violet-500/40" : ""}`}>
                  <span className={`absolute -left-[23px] top-4 h-3 w-3 rounded-full border-2 border-background ${DOT[k]}`} />
                  <button type="button" className="w-full text-left" onClick={() => { setOpen(isOpen ? null : task!.id); setEditing(null); }}>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold tabular-nums">{hm(at)}</span>
                      {k === "hot" && <Flame className="h-4 w-4 text-orange-500" />}
                      {k === "viewing" && <CalendarClock className="h-4 w-4 text-violet-500" />}
                      <span className="truncate text-sm text-muted-foreground">{who}</span>
                    </div>
                    <p className="mt-0.5 font-medium leading-snug">{shortTitle(task!.title, task!.contact?.name ?? null, task!.contact?.phone ?? null)}</p>
                  </button>
                  {isOpen && (
                    <div className="mt-2 space-y-2">
                      {task!.reason && <p className="text-sm text-muted-foreground">{task!.reason}</p>}
                      {editing?.id === task!.id ? (
                        <div className="flex gap-2">
                          <input type="time" className="h-11 flex-1 rounded-xl border bg-background px-3 text-base" value={editing.time} onChange={(e) => setEditing({ id: task!.id, time: e.target.value })} />
                          <button type="button" className="h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground"
                            onClick={() => void act(task!, { action: "reschedule", date: dayKey(new Date(at), tz), time: editing.time }, t("moved"))}>{t("save")}</button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button type="button" className="flex h-10 items-center gap-1 rounded-xl bg-primary px-3 text-sm font-medium text-primary-foreground" onClick={() => void act(task!, { action: "done" }, t("doneMsg"))}>
                            <Check className="h-4 w-4" /> {t("done")}
                          </button>
                          <button type="button" className="h-10 rounded-xl border px-3 text-sm" onClick={() => setEditing({ id: task!.id, time: hm(at) })}>{t("changeTime")}</button>
                          {k === "viewing" && <button type="button" className="h-10 rounded-xl border px-3 text-sm text-red-600" onClick={() => void act(task!, { action: "cancel_viewing" }, t("cancelled"))}>{t("cancelViewing")}</button>}
                          {wa && <a href={wa} className="flex h-10 items-center gap-1 rounded-xl bg-green-600 px-3 text-sm font-medium text-white"><MessageCircle className="h-4 w-4" /> WhatsApp</a>}
                          {digits && <a href={`tel:+${digits}`} aria-label={t("call")} className="flex h-10 w-10 items-center justify-center rounded-xl border"><Phone className="h-4 w-4" /></a>}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}
