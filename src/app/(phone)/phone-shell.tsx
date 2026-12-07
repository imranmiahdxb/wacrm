"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CalendarDays, Layers, Plus } from "lucide-react";
import { AuthProvider, useAuth } from "@/hooks/use-auth";
import { QuickAddSheet } from "./quick-add-sheet";

function Gate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("Phone");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (!loading && !user) router.push("/login");
  }, [user, loading, router]);
  if (loading || !user) {
    return (
      <div className="flex h-dvh items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }
  const tab = (href: string, label: string, Icon: typeof Layers) => {
    const on = pathname === href;
    return (
      <Link href={href} className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${on ? "text-primary" : "text-muted-foreground"}`}>
        <Icon className="h-6 w-6" strokeWidth={on ? 2.4 : 1.8} />
        {label}
      </Link>
    );
  };
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-gradient-to-b from-primary/10 via-background to-background text-foreground">
      <div className="min-h-0 flex-1">{children}</div>
      <nav className="relative flex items-center border-t bg-background/80 backdrop-blur-xl" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        {tab("/m", t("tabJobs"), Layers)}
        <div className="flex flex-1 justify-center">
          <button type="button" aria-label={t("add")} onClick={() => setAdding(true)}
            className="-mt-7 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg shadow-primary/40 active:scale-95">
            <Plus className="h-7 w-7" />
          </button>
        </div>
        {tab("/m/today", t("tabToday"), CalendarDays)}
      </nav>
      {adding && <QuickAddSheet onClose={() => setAdding(false)} />}
    </div>
  );
}

export function PhoneShell({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <Gate>{children}</Gate>
    </AuthProvider>
  );
}
