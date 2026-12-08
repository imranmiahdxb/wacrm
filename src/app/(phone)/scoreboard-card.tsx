"use client";

// Month commission against his target, and this week's numbers. Tap the target to set it.

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Target } from "lucide-react";

interface Score {
  target: number | null;
  monthWon: number;
  monthPct: number | null;
  weekViewings: number;
  weekOffers: number;
  weekWon: number;
  openCommission: number;
}

const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;

export function ScoreboardCard() {
  const t = useTranslations("Phone");
  const [s, setS] = useState<Score | null>(null);
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  const load = () => fetch("/api/hermes/score").then((r) => (r.ok ? r.json() : null)).then((x) => x && setS(x)).catch(() => null);
  useEffect(() => {
    void load();
  }, []);

  async function save() {
    const n = Number(value.replace(/[^\d.]/g, ""));
    const res = await fetch("/api/hermes/score", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ monthly_target: n }) }).catch(() => null);
    if (!res?.ok) {
      toast.error(t("failed"));
      return;
    }
    setEditing(false);
    void load();
  }

  if (!s) return null;
  const pct = Math.min(100, s.monthPct ?? 0);
  return (
    <div className="rounded-2xl border bg-card p-4 shadow-sm">
      <div className="flex items-center gap-2">
        <Target className="h-4 w-4 text-primary" />
        <span className="text-sm font-semibold">{t("thisMonth")}</span>
        <button type="button" className="ml-auto text-xs text-primary" onClick={() => { setValue(s.target ? String(s.target) : ""); setEditing(true); }}>
          {s.target ? t("targetIs", { target: aed(s.target) }) : t("setTarget")}
        </button>
      </div>
      {editing ? (
        <div className="mt-3 flex gap-2">
          <input inputMode="numeric" autoFocus className="h-11 flex-1 rounded-xl border bg-background px-3 text-base" placeholder={t("targetPlaceholder")} value={value} onChange={(e) => setValue(e.target.value)} />
          <button type="button" className="h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground" onClick={() => void save()}>{t("save")}</button>
        </div>
      ) : (
        <>
          <p className="mt-2 text-2xl font-bold tabular-nums">{aed(s.monthWon)}</p>
          {s.target ? (
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-gradient-to-r from-primary to-green-500" style={{ width: `${pct}%` }} />
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            {t("weekLine", { viewings: s.weekViewings, offers: s.weekOffers, won: s.weekWon })} · {t("openComm", { amount: aed(s.openCommission) })}
          </p>
        </>
      )}
    </div>
  );
}
