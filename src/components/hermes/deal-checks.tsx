'use client';

// Pipeline page: "N deals Hermes filed need a check". Each shows who it is,
// what Hermes read in the chat, the last message and the unit and value, so
// he can answer without opening anything, plus a link to the chat.

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { MessageCircle, Sparkles } from 'lucide-react';
import type { Deal, PipelineStage } from '@/types';
import { formatCurrency } from '@/lib/currency';
import { DealCheck } from './deal-check';

type Lead = { bedrooms?: string | null; budget?: string | null; move_in?: string | null; enquired_about?: string | null };

export function DealChecks({ deals, stages, onChange }: { deals: Deal[]; stages: PipelineStage[]; onChange: () => void }) {
  const t = useTranslations('DealCheck');
  const [hidden, setHidden] = useState(false);
  const pending = deals.filter((d) => d.hermes_check === 'pending');
  if (!pending.length) return null;
  const stageName = (id: string) => stages.find((s) => s.id === id)?.name ?? '';
  return (
    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-4 w-4 text-amber-600" />
        <span className="font-medium">{t('bannerTitle', { count: pending.length })}</span>
        <span className="text-muted-foreground">{t('bannerDesc')}</span>
        <button type="button" className="ml-auto text-primary underline-offset-2 hover:underline" onClick={() => setHidden((o) => !o)}>
          {hidden ? t('bannerShow') : t('bannerHide')}
        </button>
      </div>
      {!hidden && (
        <ul className="mt-3 space-y-2">
          {pending.map((d) => {
            const c = d.contact as unknown as { name?: string | null; phone?: string | null; contact_type?: string | null; lead_info?: Lead | null } | undefined;
            const lead = c?.lead_info ?? null;
            const wants = [lead?.bedrooms, lead?.budget, lead?.move_in && `move-in ${lead.move_in}`].filter(Boolean).join(' · ');
            const unit = d.unit_label || lead?.enquired_about || null;
            const chatId = d.chat?.id ?? d.conversation_id ?? null;
            return (
              <li key={d.id} className="rounded-md bg-background p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="font-semibold">{c?.name || c?.phone || d.title}</span>
                  {c?.contact_type && <span className="rounded bg-muted px-1.5 text-[11px] capitalize">{c.contact_type === 'other' ? 'personal' : c.contact_type}</span>}
                  <span className="text-muted-foreground">Hermes put it in <b className="font-medium text-foreground">{stageName(d.stage_id)}</b></span>
                  {Number(d.value) > 0 && <span className="text-muted-foreground">at {formatCurrency(d.value, d.currency)}</span>}
                  {chatId && (
                    <Link href={`/inbox?c=${chatId}`} className="ml-auto inline-flex items-center gap-1 text-xs text-primary hover:underline">
                      <MessageCircle className="h-3.5 w-3.5" /> Open chat
                    </Link>
                  )}
                </div>
                {(unit || wants) && <div className="mt-0.5 text-xs text-muted-foreground">{[unit, wants].filter(Boolean).join(' · ')}</div>}
                {d.hermes_why && (
                  <div className="mt-1.5 text-xs"><span className="text-muted-foreground">Why: </span>&ldquo;{d.hermes_why}&rdquo;</div>
                )}
                {d.chat?.last_message_text && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    Last message{d.chat_ago ? ` (${d.chat_ago} ago)` : ''}: <span className="text-foreground">{d.chat.last_message_text.slice(0, 160)}</span>
                  </div>
                )}
                <DealCheck dealId={d.id} value={d.value} onDone={onChange} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
