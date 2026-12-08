'use client';

// The listing desk's checklist on a job card: tap what's in, then "It's live".

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Check, Rocket } from 'lucide-react';

const ITEMS = ['title_deed', 'owner_id', 'form_a', 'photos', 'price', 'availability'] as const;

export function ListingChecklist({ unitId, checklist, onDone }: { unitId: string; checklist: Record<string, string> | null; onDone: () => void }) {
  const t = useTranslations('Listing');
  const [busy, setBusy] = useState(false);
  const have = checklist ?? {};
  const ready = ITEMS.every((i) => have[i]);

  async function send(body: Record<string, unknown>, ok: (r: { matched?: number }) => string) {
    setBusy(true);
    const res = await fetch(`/api/hermes/units/${unitId}/listing`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      toast.error(t('failed'));
      return;
    }
    toast.success(ok(await res.json().catch(() => ({}))));
    onDone();
  }

  return (
    <div className="mt-3 space-y-2" data-noswipe>
      <div className="flex flex-wrap gap-1.5">
        {ITEMS.map((i) => (
          <button key={i} type="button" disabled={busy || Boolean(have[i])} onClick={() => void send({ tick: i }, () => t('ticked'))}
            className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${have[i] ? 'border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400' : 'bg-background'}`}>
            {have[i] && <Check className="h-3 w-3" />} {t(`item_${i}`)}
          </button>
        ))}
      </div>
      <button type="button" disabled={busy} onClick={() => void send({ live: true }, (r) => t('liveDone', { count: r.matched ?? 0 }))}
        className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold ${ready ? 'bg-primary text-primary-foreground' : 'border'}`}>
        <Rocket className="h-4 w-4" /> {t('itsLive')}
      </button>
    </div>
  );
}
