'use client';

// "Is this deal in the right place?" — Right / move to another stage
// or pipeline / not a deal. Used in Needs you and on the Pipeline page.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STAGES = {
  rent: ['New enquiry', 'Viewing', 'Offer', 'Agreed', 'Contract & Ejari', 'Moved in', 'Lost'],
  sale: ['Enquiry', 'Viewing', 'Offer', 'MOU / Form F', 'Transfer', 'Completed', 'Lost'],
} as const;

export function DealCheck({ dealId, onDone }: { dealId: string; onDone: () => void }) {
  const t = useTranslations('DealCheck');
  const [busy, setBusy] = useState(false);

  async function send(body: Record<string, string>) {
    setBusy(true);
    const res = await fetch(`/api/hermes/deals/${dealId}/review`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return toast.error(t('failed'));
    toast.success(body.verdict === 'right' ? t('thanks') : body.verdict === 'not_deal' ? t('removed') : t('moved'));
    onDone();
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void send({ verdict: 'right' })}>
        <Check className="mr-1 h-3.5 w-3.5" /> {t('right')}
      </Button>
      <select
        className="h-7 rounded-md border bg-background px-1 text-xs"
        disabled={busy}
        defaultValue=""
        aria-label={t('moveTo')}
        onChange={(e) => {
          const [kind, stage] = e.target.value.split('|');
          if (kind && stage) void send({ verdict: 'move', kind, stage });
        }}
      >
        <option value="" disabled>{t('moveTo')}</option>
        <optgroup label={t('leasing')}>
          {STAGES.rent.map((s) => <option key={`r${s}`} value={`rent|${s}`}>{s}</option>)}
        </optgroup>
        <optgroup label={t('sales')}>
          {STAGES.sale.map((s) => <option key={`s${s}`} value={`sale|${s}`}>{s}</option>)}
        </optgroup>
      </select>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void send({ verdict: 'not_deal' })}>
        <X className="mr-1 h-3.5 w-3.5" /> {t('notDeal')}
      </Button>
    </div>
  );
}
