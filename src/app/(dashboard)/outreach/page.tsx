"use client";

// Owner outreach: today's batch for the 9–11am block. Nothing sends until you tap Approve on that row;
// approved messages leave 2–5 minutes apart from your WhatsApp.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { OutreachDay, OutreachRow } from "@/lib/hermes/outreach";

const STATUS_STYLE: Record<OutreachRow["status"], string> = {
  pending: "bg-muted text-muted-foreground",
  approved: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  sent: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  replied: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  skipped: "bg-muted text-muted-foreground line-through",
  failed: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200",
};

export default function OutreachPage() {
  const [day, setDay] = useState<OutreachDay | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/hermes/outreach", { cache: "no-store" });
    if (r.ok) setDay(await r.json());
    else toast.error("Couldn't load today's outreach");
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 30_000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [load]);

  const act = async (row: OutreachRow, action: "approve" | "edit" | "skip", message?: string) => {
    const r = await fetch(`/api/hermes/outreach/${row.id}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, message }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { toast.error(j.error ?? "Something went wrong"); return; }
    if (action === "approve") toast.success(`Queued: goes out ${j.scheduled_for ? `at ${j.scheduled_for.slice(11, 16)}` : "shortly"}`);
    void load();
  };
  const pause = async (paused: boolean) => {
    await fetch("/api/hermes/outreach/pause", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paused }) });
    void load();
  };

  if (!day) return <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">Building today&apos;s batch…</div>;
  const poolTotal = Object.values(day.pool).reduce((a, b) => a + b, 0);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="rounded-lg border p-4">
        <div className="flex items-baseline justify-between">
          <h1 className="text-lg font-semibold">Owner outreach</h1>
          <span className="text-sm text-muted-foreground">{day.date}</span>
        </div>
        <div className="mt-2 text-2xl font-semibold">{day.done} <span className="text-base font-normal text-muted-foreground">/ {day.target} messaged today</span></div>
        <div className="mt-1 text-xs text-muted-foreground">
          {day.ramp_note} {day.counts.replied ? `· ${day.counts.replied} replied (they're in Reply Now)` : ""}
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
          Pool: {poolTotal} owners ({day.pool.regis_crown} St Regis / Burj Crown, {day.pool.expired} expired, {day.pool.renewal} renewals, {day.pool.revival} revivals)
        </div>
        {day.paused ? (
          <div className="mt-3 rounded-md border border-red-300 bg-red-50 p-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
            Paused: two messages failed today. Check the reader is on, then
            <button className="ml-1 underline" onClick={() => pause(false)}>resume</button>.
          </div>
        ) : (
          <button className="mt-2 text-xs text-muted-foreground underline" onClick={() => pause(true)}>Pause outreach</button>
        )}
      </div>

      {day.rows.length === 0 && (
        <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {poolTotal === 0
            ? "No owners in the pool yet. Hercules adds them from the cold-call sheet (POST /api/v1/outreach/owners)."
            : "Nobody's due today: everyone in the pool was messaged in the last 30 days or has a live deal."}
        </div>
      )}

      <div className="space-y-3">
        {day.rows.map((row) => <Row key={row.id} row={row} onAct={act} />)}
      </div>
      <p className="pb-6 text-center text-xs text-muted-foreground">
        Replies appear on the <Link href="/board" className="underline">Money Board</Link> under Reply Now. Nobody is messaged twice within 30 days.
      </p>
    </div>
  );
}

function Row({ row, onAct }: { row: OutreachRow; onAct: (r: OutreachRow, a: "approve" | "edit" | "skip", m?: string) => Promise<void> }) {
  const [text, setText] = useState(row.message);
  const [busy, setBusy] = useState(false);
  const changed = text.trim() !== row.message.trim();
  const run = async (a: "approve" | "edit" | "skip") => { setBusy(true); await onAct(row, a, a === "skip" ? undefined : text); setBusy(false); };
  return (
    <div className="rounded-lg border bg-card p-3 text-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{row.name || row.phone}</div>
          <div className="truncate text-xs text-muted-foreground">
            {row.category_label}{row.building ? ` · ${row.building}` : ""}{row.unit ? ` ${row.unit}` : ""}
          </div>
          {row.note && <div className="mt-0.5 text-xs text-muted-foreground">📝 {row.note}</div>}
        </div>
        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${STATUS_STYLE[row.status]}`}>
          {row.status === "approved" && row.scheduled_for ? `sends ${row.scheduled_for.slice(11, 16)}` : row.status}
        </span>
      </div>
      {row.status === "pending" ? (
        <>
          <Textarea className="mt-2" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="flex-1" disabled={busy || !text.trim()} onClick={() => run("approve")}>Approve</Button>
            {changed && <Button size="sm" variant="outline" disabled={busy} onClick={() => run("edit")}>Save edit</Button>}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run("skip")}>Skip</Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 whitespace-pre-wrap text-xs">{row.message}</p>
          {row.status === "approved" && (
            <button className="mt-1 text-xs text-muted-foreground underline" disabled={busy} onClick={() => run("skip")}>Cancel before it sends</button>
          )}
          {row.error && <p className="mt-1 text-xs text-red-600">{row.error}</p>}
        </>
      )}
    </div>
  );
}
