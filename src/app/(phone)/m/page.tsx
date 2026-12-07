"use client";

// ============================================================
// The phone app: one full-screen job card per person, most urgent
// first. Swipe up → their WhatsApp chat (with Hermes's draft typed in)
// to finish it. Swipe left / right → next / previous card. Every
// action (done, snooze, move or cancel a viewing, confirm a time)
// updates the CRM and Google Calendar at once, and changes made
// anywhere else show up here live.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClock, Check, ChevronUp, Clock, Flame, MessageCircle, Phone, RefreshCw, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { buildCards, shortTitle, type TodoCard, type TodoTask } from "@/lib/hermes/todo-cards";
import { DealCheck } from "@/components/hermes/deal-check";
import { TypePicker } from "@/components/hermes/type-picker";

type Task = TodoTask & { viewing_key?: string | null };
interface Msg { id: string; sender_type: string; content_text: string | null; created_at: string }

const SWIPE = 70;

function waLink(phone: string | null, text: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

function localParts(iso: string | null, tz: string): { date: string; time: string } {
  const d = iso ? new Date(iso) : new Date();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d);
  return { date, time };
}

export default function PhonePage() {
  const t = useTranslations("Phone");
  const supabase = useMemo(() => createClient(), []);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tz, setTz] = useState("Asia/Dubai");
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<{ key: string | null; index: number }>({ key: null, index: 0 });
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; mode: "reschedule" | "confirm_viewing"; date: string; time: string } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);

  const load = useCallback(async () => {
    const [{ data }, { data: s }] = await Promise.all([
      supabase
        .from("tasks")
        .select("id, title, reason, draft_message, due_at, priority, type, source, contact_id, deal_id, viewing_key, contact:contacts(id, name, phone, contact_type, temperature, ai_summary, lead_info, conversations(id))")
        .eq("status", "open")
        .order("due_at", { ascending: true, nullsFirst: false })
        .limit(500),
      supabase.from("assistant_settings").select("timezone").maybeSingle(),
    ]);
    setTasks((data ?? []) as unknown as Task[]);
    if (s?.timezone) setTz(s.timezone as string);
    setNow(Date.now());
    setLoading(false);
  }, [supabase]);

  // First load, live updates from anywhere (Hermes, the desktop CRM), and a refresh when the app comes back.
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 600);
    };
    const channel = supabase.channel("phone-tasks").on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, soon).subscribe();
    const onShow = () => document.visibilityState === "visible" && soon();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearTimeout(first);
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onShow);
      void supabase.removeChannel(channel);
    };
  }, [supabase, load]);

  const cards = useMemo(() => buildCards(tasks, now, tz), [tasks, now, tz]);
  // Stay on the same person when the list changes underneath.
  const at = useMemo(() => {
    if (!cards.length) return 0;
    const keep = selected.key ? cards.findIndex((c) => c.key === selected.key) : -1;
    return keep >= 0 ? keep : Math.min(selected.index, cards.length - 1);
  }, [cards, selected]);
  const card: TodoCard | null = cards[at] ?? null;

  const conversationId = card?.conversationId ?? null;
  useEffect(() => {
    if (!conversationId) return;
    let live = true;
    void supabase
      .from("messages")
      .select("id, sender_type, content_text, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(4)
      .then(({ data }) => live && setMsgs(((data ?? []) as Msg[]).reverse()));
    return () => {
      live = false;
    };
  }, [supabase, conversationId]);

  const go = (step: number) => {
    if (!cards.length) return;
    const next = (at + step + cards.length) % cards.length;
    setSelected({ key: cards[next].key, index: next });
    setEditing(null);
  };

  const draft = card?.tasks.find((x) => x.draft_message)?.draft_message ?? null;
  const wa = card ? waLink(card.phone, draft) : null;

  // Swipe: up → WhatsApp, left/right → next/previous.
  const start = useRef<{ x: number; y: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
    const el = e.target as HTMLElement;
    if (el.closest("input, select, button, a, [data-noswipe]")) return;
    start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  }
  function onTouchEnd(e: React.TouchEvent) {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.changedTouches[0].clientX - s.x;
    const dy = e.changedTouches[0].clientY - s.y;
    if (dy < -SWIPE && Math.abs(dx) < 60) {
      if (wa) window.location.href = wa;
      else toast.error(t("noNumber"));
    } else if (Math.abs(dx) > SWIPE && Math.abs(dy) < 60) {
      go(dx < 0 ? 1 : -1);
    }
  }

  async function act(task: Task, body: Record<string, unknown>, okMsg: string) {
    setBusy(task.id);
    const res = await fetch(`/api/hermes/tasks/${task.id}/action`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return toast.error(t("failed"));
    toast.success(okMsg);
    setEditing(null);
    void load();
  }

  if (loading) {
    return <div className="flex h-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>;
  }

  if (!card) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <Check className="h-12 w-12 text-primary" />
        <p className="text-lg font-semibold">{t("allClear")}</p>
        <p className="text-sm text-muted-foreground">{t("allClearDesc")}</p>
      </div>
    );
  }

  const fmt = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";
  const attentionLabel: Record<string, string> = { needs_you: t("needsYou"), overdue: t("overdue"), today: t("today"), week: t("thisWeek"), later: t("later") };

  return (
    <div className="flex h-full flex-col" style={{ paddingTop: "env(safe-area-inset-top)", paddingBottom: "env(safe-area-inset-bottom)" }}>
      {/* Top bar */}
      <div className="flex items-center gap-2 px-4 py-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">Hermes</span>
        <span>{t("position", { at: at + 1, total: cards.length })}</span>
        <button type="button" aria-label={t("refresh")} className="ml-auto rounded-full p-1.5 hover:bg-muted" onClick={() => void load()}>
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>
      <div className="mx-4 mb-2 flex gap-1">
        {cards.slice(0, 30).map((c, i) => (
          <span key={c.key} className={`h-1 flex-1 rounded-full ${i === at ? "bg-primary" : c.attention === "needs_you" || c.attention === "overdue" ? "bg-amber-500/50" : "bg-muted"}`} />
        ))}
      </div>

      {/* The job card */}
      <div className="relative mx-3 flex min-h-0 flex-1 flex-col rounded-2xl border bg-card shadow-sm" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="border-b p-4">
          <div className="flex items-center gap-2">
            {card.tasks.some((x) => x.title.includes("🔥")) && <Flame className="h-5 w-5 text-orange-500" />}
            <h1 className="truncate text-xl font-semibold">{card.name}</h1>
            <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${card.attention === "needs_you" || card.attention === "overdue" ? "bg-amber-500/15 text-amber-600" : "bg-muted text-muted-foreground"}`}>
              {attentionLabel[card.attention]}
            </span>
          </div>
          {card.wants && <p className="mt-1 text-sm text-muted-foreground">{card.wants}</p>}
          {card.nextStep && <p className="mt-1 text-sm"><span className="font-medium">{t("next")}</span> {card.nextStep}</p>}
          {card.contactId && !card.contactType && (
            <div className="mt-2" data-noswipe><TypePicker contactId={card.contactId} current={null} onSaved={() => void load()} /></div>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4" data-noswipe>
          {(card.tasks as Task[]).map((task) => {
            const isViewing = task.type === "viewing";
            const isConfirm = (task.viewing_key ?? "").endsWith("|confirm");
            const edit = editing?.id === task.id ? editing : null;
            return (
              <div key={task.id} className="rounded-xl border p-3">
                <div className="flex items-start gap-2">
                  {isViewing ? <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> : <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{shortTitle(task.title, card.name, card.phone)}</p>
                    {task.due_at && <p className="text-xs text-muted-foreground">{fmt(task.due_at)}</p>}
                    {task.reason && <p className="mt-1 text-xs text-muted-foreground">{task.reason}</p>}
                  </div>
                </div>

                {task.deal_id && <DealCheck dealId={task.deal_id} onDone={() => void load()} />}
                {task.type === "approval" && task.title.startsWith("Who is") && task.contact_id && (
                  <div className="mt-2"><TypePicker contactId={task.contact_id} current={null} onSaved={() => void load()} /></div>
                )}

                {edit && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <input type="date" className="h-10 rounded-lg border bg-background px-2 text-sm" value={edit.date} onChange={(e) => setEditing({ ...edit, date: e.target.value })} />
                    <input type="time" className="h-10 rounded-lg border bg-background px-2 text-sm" value={edit.time} onChange={(e) => setEditing({ ...edit, time: e.target.value })} />
                    <button type="button" disabled={busy === task.id} className="h-10 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground"
                      onClick={() => void act(task, { action: edit.mode, date: edit.date, time: edit.time }, edit.mode === "reschedule" ? t("moved") : t("booked"))}>
                      {t("save")}
                    </button>
                    <button type="button" className="h-10 px-2 text-sm text-muted-foreground" onClick={() => setEditing(null)}>{t("close")}</button>
                  </div>
                )}

                {!edit && !task.deal_id && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" disabled={busy === task.id} className="flex h-9 items-center gap-1 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground" onClick={() => void act(task, { action: "done" }, t("doneMsg"))}>
                      <Check className="h-4 w-4" /> {t("done")}
                    </button>
                    {isConfirm && (
                      <button type="button" className="h-9 rounded-lg border px-3 text-sm" onClick={() => setEditing({ id: task.id, mode: "confirm_viewing", ...localParts(task.due_at, tz) })}>
                        {t("confirmTime")}
                      </button>
                    )}
                    {isViewing && (
                      <>
                        <button type="button" className="h-9 rounded-lg border px-3 text-sm" onClick={() => setEditing({ id: task.id, mode: "reschedule", ...localParts(task.due_at, tz) })}>{t("changeTime")}</button>
                        <button type="button" disabled={busy === task.id} className="flex h-9 items-center gap-1 rounded-lg border px-3 text-sm text-red-600" onClick={() => void act(task, { action: "cancel_viewing" }, t("cancelled"))}>
                          <X className="h-4 w-4" /> {t("cancelViewing")}
                        </button>
                      </>
                    )}
                    {!isViewing && (
                      <select aria-label={t("snooze")} defaultValue="" disabled={busy === task.id} className="h-9 rounded-lg border bg-background px-2 text-sm"
                        onChange={(e) => e.target.value && void act(task, { action: "snooze", hours: Number(e.target.value) }, t("snoozed"))}>
                        <option value="" disabled>{t("snooze")}</option>
                        <option value="2">{t("in2h")}</option>
                        <option value="24">{t("tomorrow")}</option>
                        <option value="168">{t("nextWeek")}</option>
                      </select>
                    )}
                    {!isViewing && !isConfirm && (
                      <button type="button" className="h-9 rounded-lg border px-3 text-sm" onClick={() => setEditing({ id: task.id, mode: "reschedule", ...localParts(task.due_at, tz) })}>{t("changeTime")}</button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {(card.tasks[0]?.contact?.ai_summary || msgs.length > 0) && (
            <div className="rounded-xl bg-muted/40 p-3 text-xs">
              {card.tasks[0]?.contact?.ai_summary && <p className="whitespace-pre-line leading-relaxed">{card.tasks[0].contact.ai_summary}</p>}
              {msgs.length > 0 && conversationId === card.conversationId && (
                <div className="mt-2 space-y-1 border-t pt-2">
                  {msgs.map((m) => (
                    <p key={m.id} className={m.sender_type === "customer" ? "" : "text-muted-foreground"}>
                      <span className="font-medium">{m.sender_type === "customer" ? card.name.split(" ")[0] : t("you")}:</span> {m.content_text ?? "…"}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Swipe-up handle */}
        <a href={wa ?? undefined} onClick={(e) => { if (!wa) { e.preventDefault(); toast.error(t("noNumber")); } }}
          className="flex flex-col items-center gap-0.5 border-t py-2 text-xs text-muted-foreground">
          <ChevronUp className="h-4 w-4 animate-bounce" />
          {draft ? t("swipeDraft") : t("swipe")}
        </a>
      </div>

      {/* Bottom actions */}
      <div className="grid grid-cols-3 gap-2 p-3">
        <button type="button" className="h-12 rounded-xl border text-sm" onClick={() => go(-1)}>{t("prev")}</button>
        <div className="flex gap-2">
          {card.phone && (
            <a href={`tel:${card.phone.replace(/[^\d+]/g, "")}`} aria-label={t("call")} className="flex h-12 flex-1 items-center justify-center rounded-xl border"><Phone className="h-5 w-5" /></a>
          )}
          {wa && (
            <a href={wa} aria-label="WhatsApp" className="flex h-12 flex-1 items-center justify-center rounded-xl bg-green-600 text-white"><MessageCircle className="h-5 w-5" /></a>
          )}
        </div>
        <button type="button" className="h-12 rounded-xl bg-primary text-sm font-medium text-primary-foreground" onClick={() => go(1)}>{t("nextCard")}</button>
      </div>
    </div>
  );
}
