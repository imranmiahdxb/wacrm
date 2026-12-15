"use client";

// Money Board: the home page. Who to reply to, what's moving, and where the money is.
// Cash (paid this month) and pipeline (weighted) are shown apart and never added together.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent,
} from "@dnd-kit/core";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { COLUMNS, COLUMN_LABEL, waitLabel, type Board, type BoardCard, type BoardColumn } from "@/lib/hermes/board";
import type { CardDetail } from "@/lib/hermes/board-card";

const aed = (n: number | null | undefined) => (n ? `AED ${Math.round(n).toLocaleString("en-GB")}` : "—");
const TYPE_STYLE: Record<string, string> = {
  tenant: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  owner: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  buyer: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  investor: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  agent: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
};

function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}

export default function MoneyBoardPage() {
  const [board, setBoard] = useState<Board | null>(null);
  const [tab, setTab] = useState<BoardColumn>("reply_now");
  const [open, setOpen] = useState<BoardCard | null>(null);
  const [paying, setPaying] = useState<BoardCard | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/hermes/board", { cache: "no-store" });
    if (r.ok) setBoard(await r.json());
    else toast.error("Couldn't load the board");
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 60_000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [load]);

  const move = useCallback(async (card: BoardCard, to: BoardColumn, extra?: { amount: number; paid_at: string }) => {
    if (to === card.column) return;
    if (to === "reply_now") { toast.message("Reply Now fills itself from WhatsApp"); return; }
    if (to === "paid" && !extra) { setPaying(card); return; }
    // Show it moved straight away; the reload confirms.
    setBoard((b) => b && ({ ...b, columns: Object.fromEntries(COLUMNS.map((k) => [k, k === to ? [{ ...card, column: to }, ...b.columns[k]] : b.columns[k].filter((c) => c.id !== card.id)])) as Board["columns"] }));
    const r = await fetch("/api/hermes/board/move", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ card_id: card.id, to, from: card.column, ...(extra ?? {}) }),
    });
    if (!r.ok) toast.error((await r.json().catch(() => ({}))).error ?? "Couldn't move it");
    else toast.success(`${card.name} → ${COLUMN_LABEL[to]}`);
    void load();
  }, [load]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    const card = e.active.data.current?.card as BoardCard | undefined;
    const to = e.over?.id as BoardColumn | undefined;
    if (card && to) void move(card, to);
  };

  if (!board) {
    return <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">Loading the board…</div>;
  }
  const s = board.summary;

  return (
    <div className="-m-4 flex h-[calc(100%+2rem)] flex-col sm:-m-6 sm:h-[calc(100%+3rem)]">
      <Strip board={board} onRefresh={load} />

      {/* Phone: one column at a time. */}
      <div className="flex gap-1.5 overflow-x-auto border-b px-3 py-2 lg:hidden">
        {COLUMNS.map((k) => (
          <button key={k} onClick={() => setTab(k)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ${tab === k ? "bg-foreground text-background" : "bg-muted text-muted-foreground"}`}>
            {COLUMN_LABEL[k]} <span className="opacity-70">{board.columns[k].length}</span>
          </button>
        ))}
      </div>

      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="flex-1 overflow-y-auto p-3 lg:hidden">
          <div className="space-y-2">
            {board.columns[tab].map((c) => <Card key={c.id} card={c} onOpen={setOpen} />)}
            {board.columns[tab].length === 0 && <Empty column={tab} />}
          </div>
        </div>
        <div className="hidden flex-1 gap-3 overflow-x-auto p-4 lg:grid lg:grid-cols-5">
          {COLUMNS.map((k) => <Column key={k} id={k} cards={board.columns[k]} onOpen={setOpen} />)}
        </div>
      </DndContext>

      <Panel card={open} onClose={() => setOpen(null)} onMove={move} onChanged={load} />
      <PaidDialog card={paying} onClose={() => setPaying(null)} onSave={(amount, date) => { const c = paying!; setPaying(null); void move(c, "paid", { amount, paid_at: date }); }} />
      <span className="sr-only">{s.generated_at}</span>
    </div>
  );
}

function Strip({ board, onRefresh }: { board: Board; onRefresh: () => void }) {
  const s = board.summary;
  const pct = Math.min(100, Math.round((s.cash_this_month / (s.cash_target || 1)) * 100));
  return (
    <div className="grid grid-cols-2 gap-2 border-b bg-background p-3 lg:grid-cols-4 lg:px-4">
      <div className="col-span-2 rounded-lg border p-3 lg:col-span-1">
        <div className="flex items-baseline justify-between text-xs text-muted-foreground">
          <span>Cash received this month</span><span>{pct}%</span>
        </div>
        <div className="mt-1 text-lg font-semibold">{aed(s.cash_this_month)} <span className="text-sm font-normal text-muted-foreground">/ {aed(s.cash_target)}</span></div>
        <div className="mt-2 h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-emerald-600" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="rounded-lg border border-dashed p-3">
        <div className="text-xs text-muted-foreground">Pipeline (weighted, not cash)</div>
        <div className="mt-1 text-lg font-semibold">{aed(s.pipeline_weighted)}</div>
        <div className="text-[11px] text-muted-foreground">Agreed 80% {aed(s.pipeline_agreed_weighted)} · Offer 40% {aed(s.pipeline_offer_weighted)}</div>
      </div>
      <div className="grid grid-cols-2 gap-2 lg:contents">
        <Link href="/outreach" className="rounded-lg border p-3 hover:border-primary/50">
          <div className="text-xs text-muted-foreground">Owner outreach today</div>
          <div className="mt-1 text-lg font-semibold">{s.outreach_done_today} / {s.outreach_target}</div>
        </Link>
        <div className="relative rounded-lg border p-3">
          <div className="text-xs text-muted-foreground">Replies owed</div>
          <div className={`mt-1 text-lg font-semibold ${s.replies_owed ? "text-red-600" : ""}`}>{s.replies_owed}</div>
          <button onClick={onRefresh} aria-label="Refresh" className="absolute right-2 top-2 text-muted-foreground hover:text-foreground"><RefreshCw className="h-3.5 w-3.5" /></button>
        </div>
      </div>
    </div>
  );
}

function Column({ id, cards, onOpen }: { id: BoardColumn; cards: BoardCard[]; onOpen: (c: BoardCard) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const total = cards.reduce((s, c) => s + (id === "paid" ? c.amount_received ?? 0 : c.est_commission), 0);
  return (
    <div ref={setNodeRef} className={`flex min-h-0 flex-col rounded-lg bg-muted/40 ${isOver ? "ring-2 ring-primary" : ""}`}>
      <div className="flex items-baseline justify-between px-3 py-2">
        <span className="text-sm font-semibold">{COLUMN_LABEL[id]} <span className="font-normal text-muted-foreground">{cards.length}</span></span>
        {total > 0 && <span className="text-[11px] text-muted-foreground">{aed(total)}</span>}
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
        {cards.map((c) => <Card key={c.id} card={c} onOpen={onOpen} />)}
        {cards.length === 0 && <Empty column={id} />}
      </div>
    </div>
  );
}

function Empty({ column }: { column: BoardColumn }) {
  return <p className="px-2 py-6 text-center text-xs text-muted-foreground">{column === "reply_now" ? "Nobody's waiting on you." : "Nothing here."}</p>;
}

function Card({ card, onOpen }: { card: BoardCard; onOpen: (c: BoardCard) => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id, data: { card } });
  const wait = waitLabel(card.wait_hours);
  const late = (card.wait_hours ?? 0) >= 24;
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} onClick={() => onOpen(card)}
      className={`cursor-pointer rounded-lg border bg-card p-3 text-sm shadow-sm hover:border-primary/50 ${isDragging ? "opacity-50" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{card.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            {card.contact_type && <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${TYPE_STYLE[card.contact_type] ?? "bg-muted"}`}>{card.contact_type}</span>}
            {card.column === "reply_now" && card.stage && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px]">{card.stage}</span>}
            {card.salesforce_enquiry_id && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] text-sky-800 dark:bg-sky-950 dark:text-sky-200">{card.salesforce_enquiry_id}</span>}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-semibold text-emerald-700 dark:text-emerald-400">{card.column === "paid" ? aed(card.amount_received) : aed(card.est_commission)}</div>
          {card.value ? <div className="text-[11px] text-muted-foreground">{aed(card.value)}</div> : null}
        </div>
      </div>
      {card.unit && <div className="mt-1 truncate text-xs text-muted-foreground">🏢 {card.unit}</div>}
      {card.last_msg_text && (
        <div className="mt-1.5 line-clamp-2 text-xs">
          <span className="text-muted-foreground">{card.last_msg_from === "me" ? "You: " : ""}</span>{card.last_msg_text}
          <span className="ml-1 text-muted-foreground">· {ago(card.last_msg_at)}</span>
        </div>
      )}
      {wait && <div className={`mt-1 text-xs font-medium ${late ? "text-red-600" : "text-amber-600"}`}>{wait}</div>}
      {card.next_action && <div className="mt-1 truncate text-xs text-muted-foreground">→ {card.next_action}</div>}
    </div>
  );
}

function Panel({ card, onClose, onMove, onChanged }: {
  card: BoardCard | null; onClose: () => void; onMove: (c: BoardCard, to: BoardColumn) => void; onChanged: () => void;
}) {
  const [detail, setDetail] = useState<CardDetail | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const contactId = card?.contact_id ?? null;

  useEffect(() => {
    if (!contactId) return;
    let cancelled = false;
    void fetch(`/api/hermes/board/card/${contactId}`).then((r) => (r.ok ? r.json() : null)).then((d: CardDetail | null) => {
      if (cancelled) return;
      setDetail(d);
      setText(d?.draft?.text ?? "");
    });
    return () => { cancelled = true; setDetail(null); setText(""); };
  }, [contactId]);

  const post = async (url: string, body: unknown) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "Something went wrong");
    return j;
  };

  const send = async () => {
    if (!detail?.conversation_id || !text.trim()) return;
    setBusy("send");
    try {
      await post("/api/whatsapp/send", { conversation_id: detail.conversation_id, message_type: "text", content_text: text.trim() });
      if (detail.draft) await createClient().from("tasks").update({ status: "done" }).eq("id", detail.draft.task_id);
      toast.success("Sending from your WhatsApp");
      onClose(); onChanged();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const draft = async () => {
    if (!contactId) return;
    setBusy("draft");
    try { const j = await post("/api/hermes/board/draft", { contact_id: contactId }); setText(j.draft ?? ""); if (!j.draft) toast.message("Hermes had nothing to draft"); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  const clear = async (hide: boolean) => {
    if (!contactId) return;
    setBusy(hide ? "hide" : "clear");
    try { await post("/api/hermes/board/clear", { contact_id: contactId, hide }); toast.success(hide ? "Hidden: not business" : "Marked handled"); onClose(); onChanged(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };

  return (
    <Sheet open={Boolean(card)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        {card && (
          <>
            <SheetHeader>
              <SheetTitle>{card.name}</SheetTitle>
              <div className="text-xs text-muted-foreground">
                {[card.contact_type, card.unit, card.value ? aed(card.value) : null, card.est_commission ? `${aed(card.est_commission)} commission` : null].filter(Boolean).join(" · ")}
              </div>
            </SheetHeader>
            <div className="space-y-4 px-4 pb-6">
              <div className="flex flex-wrap gap-2">
                <select value={card.column} onChange={(e) => { onMove(card, e.target.value as BoardColumn); onClose(); }}
                  className="h-8 rounded-md border bg-background px-2 text-xs">
                  {COLUMNS.map((k) => <option key={k} value={k} disabled={k === "reply_now"}>{COLUMN_LABEL[k]}</option>)}
                </select>
                {detail?.conversation_id && <Link href={`/inbox?c=${detail.conversation_id}`} className="inline-flex h-8 items-center rounded-md border px-2 text-xs">Open chat</Link>}
                {card.phone && <a href={`https://wa.me/${card.phone.replace(/\D/g, "")}`} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-md border px-2 text-xs">WhatsApp</a>}
              </div>

              <div className="space-y-1.5 rounded-lg border bg-muted/30 p-2">
                {!detail && <p className="p-2 text-xs text-muted-foreground">Loading chat…</p>}
                {detail?.messages.length === 0 && <p className="p-2 text-xs text-muted-foreground">No messages yet.</p>}
                {detail?.messages.map((m, i) => (
                  <div key={i} className={`flex ${m.from === "me" ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-xs ${m.from === "me" ? "bg-emerald-100 dark:bg-emerald-950" : "bg-background border"}`}>
                      <div className="whitespace-pre-wrap break-words">{m.text ?? `[${m.type}]`}</div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">{m.at?.slice(5, 16).replace("T", " ")}</div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">Hermes&apos;s draft</span>
                  <button onClick={draft} disabled={busy !== null} className="text-xs text-primary disabled:opacity-50">{busy === "draft" ? "Writing…" : text ? "Rewrite" : "Write a draft"}</button>
                </div>
                <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} placeholder="Type or let Hermes draft a reply" />
                <Button className="w-full" onClick={send} disabled={!text.trim() || !detail?.conversation_id || busy !== null}>
                  {busy === "send" ? "Sending…" : "Approve & Send"}
                </Button>
                {card.column === "reply_now" && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" className="flex-1" disabled={busy !== null} onClick={() => clear(false)}>Handled, no reply needed</Button>
                    {!card.deal_id && <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => clear(true)}>Not business</Button>}
                  </div>
                )}
              </div>

              {detail && detail.jobs.length > 0 && (
                <div>
                  <div className="mb-1 text-xs font-medium">Open jobs and promises</div>
                  <ul className="space-y-1">
                    {detail.jobs.map((j) => (
                      <li key={j.id} className="rounded border px-2 py-1.5 text-xs">
                        {j.promise ? "🤝 " : ""}{j.title}
                        {j.due_at && <span className="ml-1 text-muted-foreground">· {j.due_at.slice(5, 16).replace("T", " ")}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {card.salesforce_enquiry_id && <p className="text-xs text-muted-foreground">Salesforce: {card.salesforce_enquiry_id}</p>}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function PaidDialog({ card, onClose, onSave }: { card: BoardCard | null; onClose: () => void; onSave: (amount: number, date: string) => void }) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  useEffect(() => {
    if (!card) return;
    const t = setTimeout(() => { setAmount(card.est_commission ? String(card.est_commission) : ""); setDate(new Date(Date.now() + 4 * 3600_000).toISOString().slice(0, 10)); }, 0);
    return () => clearTimeout(t);
  }, [card]);
  return (
    <Sheet open={Boolean(card)} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="bottom" className="mx-auto max-w-md rounded-t-xl p-4">
        <SheetHeader className="p-0"><SheetTitle>Money received: {card?.name}</SheetTitle></SheetHeader>
        <label className="text-xs">Amount received (AED)</label>
        <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
        <label className="text-xs">Date</label>
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        <Button disabled={!(Number(amount) > 0)} onClick={() => onSave(Number(amount), date)}>Mark paid</Button>
      </SheetContent>
    </Sheet>
  );
}
