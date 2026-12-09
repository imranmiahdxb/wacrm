'use client';

// "Is this deal in the right place?" Used in Needs you and on the Pipeline page.
// Right (optionally with the value fixed) / move to another stage / not a deal,
// saying who they really are, so the contact is fixed and Hermes learns.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Check, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

const STAGES = {
  rent: ['Listing appointment', 'New enquiry', 'Viewing', 'Offer', 'Agreed', 'Contract & Ejari', 'Moved in', 'Lost'],
  sale: ['Listing appointment', 'Enquiry', 'Viewing', 'Offer', 'MOU / Form F', 'Transfer', 'Completed', 'Lost'],
} as const;

const BECAUSE: Array<[string, string]> = [
  ['agent', 'An agent (sending me units or I asked them)'],
  ['personal', 'Personal / friend / not work'],
  ['advert', 'An advert or bot (ignore them)'],
  ['other', 'Something else'],
];

export function DealCheck({ dealId, value, onDone }: { dealId: string; value?: number | null; onDone: () => void }) {
  const t = useTranslations('DealCheck');
  const [busy, setBusy] = useState(false);
  const [amount, setAmount] = useState(value ? String(value) : '');

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    const v = Number(amount.replace(/[^0-9.]/g, ''));
    if (body.verdict !== 'not_deal' && amount.trim() && Number.isFinite(v) && v !== Number(value ?? 0)) body.value = v;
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
      <label className="flex items-center gap-1 text-xs text-muted-foreground">
        AED
        <input
          inputMode="numeric"
          className="h-7 w-24 rounded-md border bg-background px-1.5 text-xs text-foreground"
          placeholder="value"
          value={amount}
          disabled={busy}
          onChange={(e) => setAmount(e.target.value)}
          title="Fix the rent or price, then press Right or move it"
        />
      </label>
      <select
        className="h-7 rounded-md border bg-background px-1 text-xs"
        disabled={busy}
        defaultValue=""
        aria-label={t('notDeal')}
        onChange={(e) => e.target.value && void send({ verdict: 'not_deal', because: e.target.value })}
      >
        <option value="" disabled>✕ {t('notDeal')}, it&apos;s…</option>
        {BECAUSE.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => void send({ verdict: 'not_deal', because: 'other' })} title={t('notDeal')}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
