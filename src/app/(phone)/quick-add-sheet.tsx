"use client";

// The + button: add a viewing, a follow-up or a note for someone in a few taps.

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Kind = "viewing" | "followup" | "note";
interface Person { id: string; name: string | null; phone: string }

function nextHour(): { date: string; time: string } {
  const d = new Date(Date.now() + 3600_000);
  const tz = "Asia/Dubai";
  return {
    date: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d),
    time: `${new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(d)}:00`,
  };
}

export function QuickAddSheet({ onClose }: { onClose: () => void }) {
  const t = useTranslations("Phone");
  const supabase = useMemo(() => createClient(), []);
  const [kind, setKind] = useState<Kind>("viewing");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [person, setPerson] = useState<Person | null>(null);
  const [text, setText] = useState("");
  const [{ date, time }, setWhen] = useState(nextHour);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const q = query.trim();
    if (person || q.length < 2) return;
    const id = setTimeout(() => {
      const safe = q.replace(/[%,()]/g, " ");
      void supabase.from("contacts").select("id, name, phone").or(`name.ilike.%${safe}%,phone.ilike.%${safe.replace(/\D/g, "") || safe}%`)
        .order("updated_at", { ascending: false }).limit(8)
        .then(({ data }) => setPeople((data ?? []) as Person[]));
    }, 250);
    return () => clearTimeout(id);
  }, [query, person, supabase]);

  const needsPerson = kind !== "followup";
  const ready = (!needsPerson || person) && text.trim() && (kind === "note" || (date && time));

  async function save() {
    if (!ready) return;
    setBusy(true);
    const body = kind === "viewing"
      ? { kind, contact_id: person?.id, place: text, date, time }
      : kind === "followup" ? { kind, contact_id: person?.id ?? null, text, date, time }
      : { kind, contact_id: person?.id, text };
    const res = await fetch("/api/hermes/quick-add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      toast.error(t("failed"));
      return;
    }
    toast.success(kind === "viewing" ? t("addedViewing") : kind === "followup" ? t("addedFollowup") : t("addedNote"));
    onClose();
  }

  const field = "h-12 w-full rounded-xl border bg-background px-3 text-base";
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40" onClick={onClose}>
      <div className="max-h-[90dvh] overflow-y-auto rounded-t-3xl bg-card p-5 shadow-2xl" style={{ paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom))" }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center">
          <h2 className="text-lg font-semibold">{t("add")}</h2>
          <button type="button" aria-label={t("close")} className="ml-auto rounded-full p-2 active:bg-muted" onClick={onClose}><X className="h-5 w-5" /></button>
        </div>

        <div className="mb-4 grid grid-cols-3 gap-1 rounded-xl bg-muted p-1">
          {(["viewing", "followup", "note"] as Kind[]).map((k) => (
            <button key={k} type="button" onClick={() => setKind(k)}
              className={`h-10 rounded-lg text-sm font-medium ${kind === k ? "bg-background shadow-sm" : "text-muted-foreground"}`}>
              {t(`kind_${k}`)}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {person ? (
            <button type="button" className="flex h-12 w-full items-center justify-between rounded-xl border bg-primary/5 px-3 text-left" onClick={() => { setPerson(null); setQuery(""); }}>
              <span className="font-medium">{person.name || person.phone}</span>
              <span className="text-xs text-muted-foreground">{t("change")}</span>
            </button>
          ) : (
            <div>
              <input className={field} placeholder={needsPerson ? t("whoPlaceholder") : t("whoOptional")} value={query} onChange={(e) => setQuery(e.target.value)} />
              {people.length > 0 && query.trim().length >= 2 && (
                <div className="mt-1 overflow-hidden rounded-xl border">
                  {people.map((p) => (
                    <button key={p.id} type="button" className="flex w-full items-center justify-between border-b px-3 py-3 text-left last:border-0 active:bg-muted" onClick={() => { setPerson(p); setPeople([]); }}>
                      <span className="font-medium">{p.name || p.phone}</span>
                      <span className="text-xs text-muted-foreground">{p.phone}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {kind === "note" ? (
            <textarea className="min-h-28 w-full rounded-xl border bg-background p-3 text-base" placeholder={t("notePlaceholder")} value={text} onChange={(e) => setText(e.target.value)} />
          ) : (
            <input className={field} placeholder={kind === "viewing" ? t("placePlaceholder") : t("followupPlaceholder")} value={text} onChange={(e) => setText(e.target.value)} />
          )}

          {kind !== "note" && (
            <div className="flex gap-2">
              <input type="date" className={`${field} flex-1`} value={date} onChange={(e) => setWhen({ date: e.target.value, time })} />
              <input type="time" className={`${field} w-32`} value={time} onChange={(e) => setWhen({ date, time: e.target.value })} />
            </div>
          )}

          <button type="button" disabled={!ready || busy} onClick={() => void save()}
            className="h-12 w-full rounded-xl bg-primary text-base font-semibold text-primary-foreground disabled:opacity-40">
            {t("save")}
          </button>
        </div>
      </div>
    </div>
  );
}
