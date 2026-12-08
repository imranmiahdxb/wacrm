"use client";

// ============================================================
// The phone app, Tinder-style: one job per card, most urgent first.
//   Swipe right → done        Swipe left → later (in an hour)
//   Swipe up    → their WhatsApp chat, with Hermes's draft typed in
// Every swipe can be undone for a few seconds. Viewings, deal checks
// and "who is this?" have their own buttons on the card. All changes
// reach the CRM and Google Calendar at once, and changes made
// anywhere else show up here live.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { CalendarClock, Check, ChevronUp, Clock, Flame, MessageCircle, Phone, RefreshCw, SkipForward, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { shortTitle, taskAttention, wantsOf, type Attention, type TodoTask } from "@/lib/hermes/todo-cards";
import { loadFocusDeals, rankJobs, TODAYS, type FocusDeal } from "@/lib/hermes/focus";
import { DealCheck } from "@/components/hermes/deal-check";
import { TypePicker } from "@/components/hermes/type-picker";
import { ListingChecklist } from "@/components/hermes/listing-checklist";

type Task = TodoTask & { viewing_key?: string | null; plan_key?: string | null; unit_id?: string | null; unit?: { listing_checklist: Record<string, string> | null } | null };
interface Msg { id: string; sender_type: string; content_text: string | null }
type Swipe = "right" | "left" | "up";

const RANK: Record<Attention, number> = { needs_you: 0, overdue: 1, today: 2, week: 3, later: 4 };
const THRESHOLD = 90;

/** A "Check deal" question (other tasks can carry a deal too). */
function isCheckTask(t: { deal_id?: string | null; title: string }): boolean {
  return Boolean(t.deal_id && t.title.startsWith('Check deal:'));
}

/** In the deck now: no time, or its time has come (a couple of minutes' grace). */
function dueNow(t: { due_at: string | null }, now: number): boolean {
  return !t.due_at || Date.parse(t.due_at) <= now + 2 * 60_000;
}

function waLink(phone: string | null | undefined, text: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (/^\d+$/.test(parts[0])) return "#";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

function localParts(iso: string | null, tz: string): { date: string; time: string } {
  const d = iso ? new Date(iso) : new Date();
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d),
    time: new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(d),
  };
}

export default function PhonePage() {
  const t = useTranslations("Phone");
  const tc = useTranslations("ClientNotes");
  const supabase = useMemo(() => createClient(), []);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [tz, setTz] = useState("Asia/Dubai");
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [deals, setDeals] = useState<Map<string, FocusDeal>>(new Map());
  const [batch, setBatch] = useState(1); // how many sets of five he's asked for today
  const [doneHere, setDoneHere] = useState(0);
  const [skipped, setSkipped] = useState<string[]>([]); // kept for now: to the back of the deck
  const [gone, setGone] = useState<string[]>([]); // swiped away, waiting for the server
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [flying, setFlying] = useState<Swipe | null>(null);
  const [editing, setEditing] = useState<{ mode: "reschedule" | "confirm_viewing"; date: string; time: string } | null>(null);
  const [retype, setRetype] = useState(false);
  const [msgs, setMsgs] = useState<{ cid: string; list: Msg[] } | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: s }] = await Promise.all([
      supabase
        .from("tasks")
        .select("id, title, reason, draft_message, due_at, priority, type, source, contact_id, deal_id, viewing_key, plan_key, unit_id, unit:units(listing_checklist), contact:contacts(id, name, phone, contact_type, temperature, ai_summary, lead_info, conversations(id))")
        .eq("status", "open")
        .order("due_at", { ascending: true, nullsFirst: false })
        .limit(500),
      supabase.from("assistant_settings").select("timezone").maybeSingle(),
    ]);
    setTasks((data ?? []) as unknown as Task[]);
    setDeals(await loadFocusDeals(supabase).catch(() => new Map()));
    setGone([]);
    if (s?.timezone) setTz(s.timezone as string);
    setNow(Date.now());
    setLoading(false);
  }, [supabase]);

  // First load, live changes from anywhere, and a refresh when the app comes back to the front.
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 800);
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

  // The deck: what's due now, best first (money, urgency), five at a time.
  const ranked = useMemo(() => {
    const due = tasks.filter((x) => !gone.includes(x.id) && (showAll || dueNow(x, now)));
    const order = rankJobs(due, deals, now);
    return [...order.filter((x) => !skipped.includes(x.id)), ...order.filter((x) => skipped.includes(x.id))];
  }, [tasks, gone, skipped, now, showAll, deals]);
  const allowed = Math.max(0, batch * TODAYS - doneHere);
  const deck = useMemo(() => ranked.slice(0, allowed).map((task) => ({ task, att: taskAttention(task, now, tz) })), [ranked, allowed, now, tz]);
  const waitingCount = ranked.length - deck.length;
  const laterCount = useMemo(() => tasks.filter((x) => !gone.includes(x.id) && !dueNow(x, now)).length, [tasks, gone, now]);

  // Keep "now" moving, so jobs pushed back an hour come back on their own.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const top = deck[0]?.task ?? null;
  const under = deck[1]?.task ?? null;
  const contact = top?.contact ?? null;
  const convId = contact?.conversations?.[0]?.id ?? null;
  const isViewing = top?.type === "viewing";
  const futureViewing = Boolean(isViewing && top?.due_at && Date.parse(top.due_at) > now);
  const isConfirm = (top?.viewing_key ?? "").endsWith("|confirm");
  const isCheck = Boolean(top && isCheckTask(top));
  const isWho = top?.type === "approval" && top.title.startsWith("Who is");
  const draft = top?.draft_message ?? null;
  const wa = waLink(contact?.phone, draft);

  useEffect(() => {
    if (!convId) return;
    let live = true;
    void supabase.from("messages").select("id, sender_type, content_text").eq("conversation_id", convId)
      .order("created_at", { ascending: false }).limit(3)
      .then(({ data }) => {
        if (live) setMsgs({ cid: convId, list: ((data ?? []) as Msg[]).reverse() });
      });
    return () => {
      live = false;
    };
  }, [supabase, convId]);

  async function post(id: string, body: Record<string, unknown>): Promise<boolean> {
    const res = await fetch(`/api/hermes/tasks/${id}/action`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).catch(() => null);
    return Boolean(res?.ok);
  }

  // What each swipe means for this card.
  function meaning(dir: Swipe): string {
    if (dir === "up") return "WhatsApp";
    if (futureViewing) return t("keep");
    if (isCheck) return dir === "right" ? t("dealRight") : t("inHour");
    return dir === "right" ? t("done") : t("inHour");
  }

  async function swipe(dir: Swipe) {
    if (!top) return;
    if (dir === "up") {
      setDrag(null);
      if (wa) window.location.href = wa;
      else toast.error(t("noNumber"));
      return;
    }
    const task = top;
    const keep = futureViewing;
    setFlying(dir);
    setEditing(null);
    setRetype(false);
    await new Promise((r) => setTimeout(r, 180));
    setFlying(null);
    setDrag(null);

    // A viewing still to come isn't "done": swiping just moves it to the back of the deck.
    if (keep) {
      setSkipped((s) => [...s.filter((x) => x !== task.id), task.id]);
      return;
    }
    setGone((g) => [...g, task.id]);
    if (isCheckTask(task) && dir === "right") {
      const res = await fetch(`/api/hermes/deals/${task.deal_id}/review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ verdict: "right" }) }).catch(() => null);
      if (!res?.ok) {
        setGone((g) => g.filter((x) => x !== task.id));
        toast.error(t("failed"));
      } else setDoneHere((n) => n + 1);
      return;
    }
    const ok = await post(task.id, dir === "right" ? { action: "done" } : { action: "snooze", hours: 1 });
    if (!ok) {
      setGone((g) => g.filter((x) => x !== task.id));
      toast.error(t("failed"));
      return;
    }
    setDoneHere((n) => n + 1);
    toast(dir === "right" ? t("doneMsg") : t("snoozed"), {
      action: { label: t("undo"), onClick: () => void post(task.id, { action: "reopen", due_at: task.due_at }).then(() => load()) },
    });
  }

  // Dragging the top card.
  function onPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("input, select, button, a, [data-noswipe]")) return;
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y });
  }
  function onPointerUp(e: React.PointerEvent) {
    if (!start.current || start.current.id !== e.pointerId) return;
    start.current = null;
    const d = drag;
    if (!d) return;
    if (d.y < -THRESHOLD && Math.abs(d.x) < THRESHOLD) void swipe("up");
    else if (d.x > THRESHOLD) void swipe("right");
    else if (d.x < -THRESHOLD) void swipe("left");
    else setDrag(null);
  }

  async function saveTime(task: Task) {
    if (!editing) return;
    const ok = await post(task.id, { action: editing.mode, date: editing.date, time: editing.time });
    if (!ok) {
      toast.error(t("failed"));
      return;
    }
    toast.success(editing.mode === "reschedule" ? t("moved") : t("booked"));
    setEditing(null);
    void load();
  }

  async function cancelViewing(task: Task) {
    setGone((g) => [...g, task.id]);
    if (!(await post(task.id, { action: "cancel_viewing" }))) {
      setGone((g) => g.filter((x) => x !== task.id));
      toast.error(t("failed"));
      return;
    }
    toast(t("cancelled"));
  }

  if (loading) {
    return <div className="flex h-full items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>;
  }

  const fmt = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "";

  const dx = flying === "right" ? 600 : flying === "left" ? -600 : drag?.x ?? 0;
  const dy = flying ? 0 : Math.min(drag?.y ?? 0, 0);
  const hint: Swipe | null = drag ? (drag.y < -40 && Math.abs(drag.x) < 60 ? "up" : drag.x > 40 ? "right" : drag.x < -40 ? "left" : null) : flying;
  const name = contact?.name || contact?.phone || t("someone");
  const wants = wantsOf(contact?.lead_info ?? null);
  const accent = top?.title.includes("🔥") ? "bg-orange-500" : isViewing || isConfirm ? "bg-violet-500" : isCheck ? "bg-sky-500" : isWho ? "bg-fuchsia-500" : top?.type === "chase" || top?.type === "callback" ? "bg-amber-500" : "bg-primary";
  const att = top ? taskAttention(top, now, tz) : null;
  const attLabel: Record<Attention, string> = { needs_you: t("needsYou"), overdue: t("overdue"), today: t("today"), week: t("thisWeek"), later: t("later") };

  return (
    <div className="flex h-full select-none flex-col" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <div className="flex items-center gap-2 px-4 py-3">
        <span className="text-base font-semibold">Hermes</span>
        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary">{t("todays5", { count: deck.length })}</span>
        <a href="/dashboard?desktop=1" className="ml-auto rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground active:bg-muted">{t("fullCrm")}</a>
        <button type="button" aria-label={t("refresh")} className="rounded-full p-2 active:bg-muted" onClick={() => void load()}>
          <RefreshCw className="h-5 w-5" />
        </button>
      </div>

      <div className="relative mx-4 flex-1">
        {!top ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <Check className="h-14 w-14 text-primary" />
            <p className="text-xl font-semibold">{waitingCount > 0 ? t("fiveDone") : t("allClear")}</p>
            <p className="text-sm text-muted-foreground">{waitingCount > 0 ? t("fiveDoneDesc", { count: waitingCount }) : t("allClearDesc")}</p>
            {waitingCount > 0 && (
              <button type="button" className="mt-2 rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground" onClick={() => setBatch((b) => b + 1)}>{t("nextFive")}</button>
            )}
            {!showAll && waitingCount === 0 && laterCount > 0 && (
              <button type="button" className="mt-2 rounded-full border px-4 py-2 text-sm" onClick={() => setShowAll(true)}>{t("showUpcoming", { count: laterCount })}</button>
            )}
          </div>
        ) : (
          <>
            {deck[2] && <div className="absolute inset-0 translate-y-4 scale-[0.92] rounded-3xl border bg-card opacity-40" />}
            {under && <div className="absolute inset-0 translate-y-2 scale-[0.96] rounded-3xl border bg-card opacity-70 transition-transform" style={{ transform: drag ? `translateY(4px) scale(${0.96 + Math.min(Math.abs(drag.x) / 3000, 0.04)})` : undefined }} />}
            <div
              className="absolute inset-0 flex touch-none flex-col overflow-hidden rounded-3xl border bg-card shadow-2xl shadow-black/10"
              style={{ transform: `translate(${dx}px, ${dy}px) rotate(${dx / 18}deg)`, transition: drag && !flying ? "none" : "transform 260ms cubic-bezier(.2,.9,.3,1.2)" }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { start.current = null; setDrag(null); }}
            >
              {hint === "right" && <div className="pointer-events-none absolute left-5 top-5 z-10 -rotate-12 rounded-lg border-4 border-green-500 bg-card/80 px-3 py-1 text-xl font-bold uppercase text-green-500">{meaning("right")}</div>}
              {hint === "left" && <div className="pointer-events-none absolute right-5 top-5 z-10 rotate-12 rounded-lg border-4 border-amber-500 bg-card/80 px-3 py-1 text-xl font-bold uppercase text-amber-500">{meaning("left")}</div>}
              {hint === "up" && <div className="pointer-events-none absolute inset-x-0 bottom-24 z-10 mx-auto w-fit rounded-lg border-4 border-emerald-600 bg-card/80 px-3 py-1 text-xl font-bold text-emerald-600">WhatsApp</div>}

              <div className={`h-1.5 w-full ${accent}`} />
              <div className="p-5 pb-3">
                <div className="flex items-center gap-3">
                  <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-bold text-white ${accent}`}>
                    {top.title.includes("🔥") ? <Flame className="h-6 w-6" /> : initials(name)}
                  </div>
                  <h1 className="min-w-0 truncate text-2xl font-bold">{name}</h1>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                  {att && <span className={`rounded-full px-2 py-0.5 font-medium ${RANK[att] <= 1 ? "bg-amber-500/15 text-amber-600" : "bg-muted text-muted-foreground"}`}>{attLabel[att]}</span>}
                  {contact?.contact_type && (
                    <button type="button" data-noswipe onClick={() => setRetype((r) => !r)} className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                      {tc(`type.${contact.contact_type}`)} ▾
                    </button>
                  )}
                  {wants && <span className="text-muted-foreground">{wants}</span>}
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5">
                <div className="rounded-2xl bg-muted/50 p-4">
                  <div className="flex items-start gap-2">
                    {isViewing ? <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" /> : <Clock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />}
                    <div className="min-w-0">
                      <p className="text-lg font-semibold leading-snug">{shortTitle(top.title, contact?.name ?? null, contact?.phone ?? null)}</p>
                      {top.due_at && <p className="text-sm text-muted-foreground">{fmt(top.due_at)}</p>}
                    </div>
                  </div>
                  {top.reason && <p className="mt-2 text-sm leading-relaxed">{top.reason}</p>}
                  {draft && <p className="mt-3 rounded-xl bg-background p-3 text-sm italic">&ldquo;{draft}&rdquo;</p>}
                </div>

                {(top.plan_key ?? "").startsWith("listing|") && top.unit_id && (
                  <ListingChecklist unitId={top.unit_id} checklist={top.unit?.listing_checklist ?? null} onDone={() => void load()} />
                )}
                {isCheck && top.deal_id && <div className="mt-3" data-noswipe><DealCheck dealId={top.deal_id} onDone={() => void load()} /></div>}
                {isWho && top.contact_id && <div className="mt-3" data-noswipe><TypePicker contactId={top.contact_id} current={null} onSaved={() => void load()} /></div>}
                {!isWho && top.contact_id && (!contact?.contact_type || retype) && (
                  <div className="mt-3" data-noswipe>
                    <p className="mb-1 text-xs text-muted-foreground">{t("whoIs")}</p>
                    <TypePicker contactId={top.contact_id} current={contact?.contact_type ?? null} onSaved={() => { setRetype(false); void load(); }} />
                  </div>
                )}

                {(isViewing || isConfirm) && !editing && (
                  <div className="mt-3 flex gap-2" data-noswipe>
                    <button type="button" className="h-11 flex-1 rounded-xl border text-sm font-medium" onClick={() => setEditing({ mode: isConfirm ? "confirm_viewing" : "reschedule", ...localParts(top.due_at, tz) })}>
                      {isConfirm ? t("confirmTime") : t("changeTime")}
                    </button>
                    {isViewing && <button type="button" className="h-11 flex-1 rounded-xl border text-sm font-medium text-red-600" onClick={() => void cancelViewing(top)}>{t("cancelViewing")}</button>}
                  </div>
                )}
                {!isViewing && !isConfirm && !isCheck && !editing && (
                  <button type="button" data-noswipe className="mt-3 h-11 w-full rounded-xl border text-sm font-medium" onClick={() => setEditing({ mode: "reschedule", ...localParts(top.due_at, tz) })}>{t("changeTime")}</button>
                )}
                {editing && (
                  <div className="mt-3 space-y-2" data-noswipe>
                    <div className="flex gap-2">
                      <input type="date" className="h-11 flex-1 rounded-xl border bg-background px-3 text-base" value={editing.date} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />
                      <input type="time" className="h-11 w-32 rounded-xl border bg-background px-3 text-base" value={editing.time} onChange={(e) => setEditing({ ...editing, time: e.target.value })} />
                    </div>
                    <div className="flex gap-2">
                      <button type="button" className="h-11 flex-1 rounded-xl bg-primary text-sm font-semibold text-primary-foreground" onClick={() => void saveTime(top)}>{t("save")}</button>
                      <button type="button" className="h-11 flex-1 rounded-xl border text-sm" onClick={() => setEditing(null)}>{t("close")}</button>
                    </div>
                  </div>
                )}

                {msgs && msgs.cid === convId && msgs.list.length > 0 && (
                  <div className="mt-3 space-y-1.5 pb-3 text-sm">
                    {msgs.list.map((m) => (
                      <p key={m.id} className={m.sender_type === "customer" ? "" : "text-muted-foreground"}>
                        <span className="font-medium">{m.sender_type === "customer" ? name.split(" ")[0] : t("you")}:</span> {m.content_text ?? "…"}
                      </p>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center border-t py-2 text-xs text-muted-foreground">
                <ChevronUp className="h-4 w-4 animate-bounce" />
                {t("swipeHint")}
              </div>
            </div>
          </>
        )}
      </div>

      {top && (
        <div className="flex items-center justify-center gap-5 px-4 py-4">
          <button type="button" aria-label={meaning("left")} className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-amber-500 bg-card text-amber-500 shadow-lg active:scale-90" onClick={() => void swipe("left")}>
            {futureViewing ? <SkipForward className="h-7 w-7" /> : <X className="h-8 w-8" />}
          </button>
          {contact?.phone && (
            <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} aria-label={t("call")} className="flex h-12 w-12 items-center justify-center rounded-full border bg-card shadow active:scale-90"><Phone className="h-5 w-5" /></a>
          )}
          <button type="button" aria-label="WhatsApp" className="flex h-[72px] w-[72px] items-center justify-center rounded-full bg-green-600 text-white shadow-lg shadow-green-600/40 active:scale-90" onClick={() => void swipe("up")}>
            <MessageCircle className="h-8 w-8" />
          </button>
          <button type="button" aria-label={meaning("right")} className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-green-500 bg-card text-green-500 shadow-lg active:scale-90" onClick={() => void swipe("right")}>
            {futureViewing ? <SkipForward className="h-7 w-7" /> : <Check className="h-8 w-8" />}
          </button>
        </div>
      )}
    </div>
  );
}
