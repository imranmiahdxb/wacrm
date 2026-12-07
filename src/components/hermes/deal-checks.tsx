'use client';

// Pipeline page: "N deals Hermes filed need a check", with the
// Right / Move / Not a deal buttons for each.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Sparkles } from 'lucide-react';
import type { Deal, PipelineStage } from '@/types';
import { DealCheck } from './deal-check';

export function DealChecks({ deals, stages, onChange }: { deals: Deal[]; stages: PipelineStage[]; onChange: () => void }) {
  const t = useTranslations('DealCheck');
  const [open, setOpen] = useState(false);
  const pending = deals.filter((d) => (d as Deal & { hermes_check?: string | null }).hermes_check === 'pending');
  if (!pending.length) return null;
  const stageName = (id: string) => stages.find((s) => s.id === id)?.name ?? '';
  return (
    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-4 w-4 text-amber-600" />
        <span className="font-medium">{t('bannerTitle', { count: pending.length })}</span>
        <span className="text-muted-foreground">{t('bannerDesc')}</span>
        <button type="button" className="ml-auto text-primary underline-offset-2 hover:underline" onClick={() => setOpen((o) => !o)}>
          {open ? t('bannerHide') : t('bannerShow')}
        </button>
      </div>
      {open && (
        <ul className="mt-3 space-y-2">
          {pending.map((d) => (
            <li key={d.id} className="rounded-md bg-background p-2">
              <div className="text-sm"><span className="font-medium">{d.title}</span> <span className="text-muted-foreground">· {stageName(d.stage_id)}</span></div>
              <DealCheck dealId={d.id} onDone={onChange} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
