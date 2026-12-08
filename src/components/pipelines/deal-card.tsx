"use client";

import { dealCommission, type CommissionRule } from "@/lib/commission";
import { createContext, useContext } from "react";

import type { Deal, PipelineStage } from "@/types";
import { Building2, Calendar, Check, ListTodo, MessageCircle, Pencil, X } from "lucide-react";
import { useRouter } from "next/navigation";
import type { LeadBits } from "@/lib/hermes/todo-cards";
import { formatCurrency } from "@/lib/currency";
import { useLocale, useTranslations } from "next-intl";

/** % of value he earns on this pipeline (Leasing 5); set by the Pipeline page. */
export const CommissionContext = createContext<CommissionRule | null>(null);

interface DealCardProps {
  deal: Deal;
  stage: PipelineStage | null;
  onEdit: (deal: Deal) => void;
  isOverlay?: boolean;
}

function formatDate(dateStr: string, locale: string) {
  return new Date(dateStr).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function initials(name?: string, fallback?: string) {
  const source = (name || fallback || "?").trim();
  if (!source) return "?";
  return source.charAt(0).toUpperCase();
}

export function DealCard({ deal, stage, onEdit, isOverlay }: DealCardProps) {
  const t = useTranslations("Pipelines.card");
  const locale = useLocale();
  const contactLabel = deal.contact?.name || deal.contact?.phone || t("noContact");
  const commissionRule = useContext(CommissionContext);
  const commission = dealCommission(deal.value, commissionRule, deal.commission_override);
  const assigneeLabel = deal.assignee?.full_name || null;

  const router = useRouter();
  const lead = ((deal.contact as unknown as { lead_info?: LeadBits | null } | undefined)?.lead_info) ?? null;
  const who = deal.contact as unknown as { contact_type?: string | null; temperature?: string | null } | undefined;
  const wants = [lead?.bedrooms, lead?.budget, lead?.move_in && `move-in ${lead.move_in}`].filter(Boolean).join(" · ");
  const unit = deal.unit_label || lead?.enquired_about || null;
  const chatId = deal.chat?.id ?? deal.conversation_id ?? null;

  return (
    <div
      role="button"
      tabIndex={0}
      title={chatId ? "Open the chat" : "Edit deal"}
      onKeyDown={(e) => { if (e.key === "Enter" && !isOverlay) { if (chatId) router.push(`/inbox?c=${chatId}`); else onEdit(deal); } }}
      onClick={(e) => {
        // `onClick` still fires after a non-drag tap because the PointerSensor
        // requires 5px movement before it counts as a drag.
        if (isOverlay) return;
        e.stopPropagation();
        if (chatId) router.push(`/inbox?c=${chatId}`);
        else onEdit(deal);
      }}
      className={`group relative w-full cursor-pointer rounded-xl border border-border/50 bg-muted/70 pl-4 pr-3 py-3 text-left shadow-sm transition-all ${
        isOverlay
          ? "shadow-xl"
          : "hover:-translate-y-0.5 hover:border-border hover:bg-muted hover:shadow-lg"
      }`}
    >
      {/* 4px left accent bar using stage color */}
      <span
        aria-hidden
        className="absolute left-0 top-0 h-full w-1 rounded-l-xl"
        style={{ backgroundColor: stage?.color ?? "#94a3b8" }}
      />

      <div className="flex items-start justify-between gap-2">
        <h4 className="flex-1 text-sm font-semibold leading-snug text-foreground break-words">
          {who?.temperature === "hot" ? "🔥 " : ""}{contactLabel}
          {deal.counterparty ? <span className="font-normal text-muted-foreground"> ↔ {deal.counterparty.name || deal.counterparty.phone}</span> : null}
        </h4>
        {deal.status === "won" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold text-primary">
            <Check className="h-3 w-3" />
            {t("won")}
          </span>
        )}
        {deal.status === "lost" && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-semibold text-red-400">
            <X className="h-3 w-3" />
            {t("lost")}
          </span>
        )}
        {!isOverlay && (
          <button
            type="button"
            aria-label="Edit deal"
            title="Edit deal"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onEdit(deal); }}
            className="shrink-0 rounded p-0.5 text-muted-foreground opacity-60 hover:bg-background hover:opacity-100"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {(unit || who?.contact_type) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          {unit && <span className="inline-flex items-center gap-1 font-medium"><Building2 className="h-3 w-3" />{unit}</span>}
          {who?.contact_type && who.contact_type !== "other" && <span className="rounded bg-background px-1.5 text-[10px] capitalize text-muted-foreground">{who.contact_type}</span>}
        </div>
      )}
      {wants && <div className="mt-1 text-[11px] text-muted-foreground">{wants}</div>}

      {deal.chat?.last_message_text && (
        <div className="mt-2 flex items-start gap-1.5 rounded-md bg-background/70 px-2 py-1 text-[11px]">
          <MessageCircle className={`mt-0.5 h-3 w-3 shrink-0 ${deal.chat.unread_count ? "text-primary" : "text-muted-foreground"}`} />
          <span className="line-clamp-2 flex-1 text-muted-foreground">{deal.chat.last_message_text}</span>
          {deal.chat_ago && <span className="shrink-0 text-muted-foreground">{deal.chat_ago}</span>}
        </div>
      )}
      {deal.next_job && (
        <div className="mt-1.5 flex items-start gap-1.5 text-[11px]">
          <ListTodo className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
          <span className="line-clamp-1 flex-1">{deal.next_job.title.replace(/🔥\s*/gu, "")}</span>
          {deal.next_job.when && <span className="shrink-0 text-muted-foreground">{deal.next_job.when}</span>}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between">
        <span className="text-sm font-bold text-primary">
          {formatCurrency(deal.value, deal.currency)}
          {commissionRule && commission > 0 ? (
            <span className="ml-1.5 text-[11px] font-medium text-green-600" title={deal.commission_override != null ? "Your commission (set by hand)" : "Your commission"}>
              · {formatCurrency(commission, deal.currency)}{deal.commission_override != null ? "*" : ""}
            </span>
          ) : null}
        </span>
        <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
          {deal.expected_close_date && (
            <span className="flex items-center gap-1">
              <Calendar className="h-3 w-3" />
              {formatDate(deal.expected_close_date, locale)}
            </span>
          )}
          {assigneeLabel && (
            <span title={assigneeLabel} className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
              {initials(assigneeLabel)}
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
