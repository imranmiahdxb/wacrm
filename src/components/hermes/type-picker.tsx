'use client';

// Owner / Tenant / Buyer / Investor / Agent / Personal — Imran says who
// someone is. Hermes keeps it and never changes it.

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';

const TYPES = ['owner', 'tenant', 'buyer', 'investor', 'agent', 'other'] as const;

export function TypePicker({ contactId, current, onSaved }: { contactId: string; current: string | null; onSaved?: (type: string) => void }) {
  const t = useTranslations('ClientNotes');
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);

  async function pick(type: string) {
    if (type === value) return;
    setBusy(true);
    const res = await fetch(`/api/hermes/contacts/${contactId}/type`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return toast.error(t('typeFailed'));
    setValue(type);
    toast.success(t('typeSaved', { type: t(`type.${type}`) }));
    onSaved?.(type);
  }

  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={t('typeLabel')}>
      {TYPES.map((type) => (
        <button
          key={type}
          type="button"
          disabled={busy}
          onClick={() => void pick(type)}
          className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${value === type ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
        >
          {t(`type.${type}`)}
        </button>
      ))}
    </div>
  );
}
