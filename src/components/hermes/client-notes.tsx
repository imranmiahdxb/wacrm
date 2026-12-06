'use client';

// ============================================================
// "AI notes" on the client panel: the note-taker's running summary
// of this client, what Hermes tagged them as, and a Refresh button.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

interface Notes {
  ai_summary: string | null;
  ai_summary_at: string | null;
  contact_type: string | null;
  temperature: string | null;
}

export function ClientNotes({ contactId }: { contactId: string }) {
  const t = useTranslations('ClientNotes');
  const [notes, setNotes] = useState<Notes | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient()
      .from('contacts')
      .select('ai_summary, ai_summary_at, contact_type, temperature')
      .eq('id', contactId)
      .maybeSingle();
    setNotes((data as Notes | null) ?? null);
  }, [contactId]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  async function refresh() {
    setBusy(true);
    const res = await fetch(`/api/hermes/contacts/${contactId}/summary`, { method: 'POST' });
    setBusy(false);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      toast.error(body.error ?? t('failed'));
      return;
    }
    await load();
  }

  const when = notes?.ai_summary_at
    ? new Date(notes.ai_summary_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <div className="mt-4 rounded-md border border-border bg-muted/30 p-3 text-left">
      <div className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 text-primary" />
        <span className="text-xs font-semibold text-foreground">{t('title')}</span>
        {notes?.contact_type && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            {t(`type.${notes.contact_type}`)}
            {notes.temperature ? ` · ${t(`temp.${notes.temperature}`)}` : ''}
          </span>
        )}
        <Button size="icon" variant="ghost" className="ml-auto h-6 w-6" aria-label={t('refresh')} disabled={busy} onClick={() => void refresh()}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        </Button>
      </div>
      {notes?.ai_summary ? (
        <>
          <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-foreground">{notes.ai_summary}</p>
          {when && <p className="mt-2 text-[10px] text-muted-foreground">{t('updated', { when })}</p>}
        </>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">{t('empty')}</p>
      )}
    </div>
  );
}
