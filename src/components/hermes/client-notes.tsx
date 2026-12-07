'use client';

// ============================================================
// "AI notes" on the client panel: the note-taker's running summary
// of this client, what Hermes tagged them as, and a Refresh button.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CalendarClock, ExternalLink, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { TypePicker } from './type-picker';
import { Button } from '@/components/ui/button';

interface Notes {
  ai_summary: string | null;
  ai_summary_at: string | null;
  contact_type: string | null;
  temperature: string | null;
  lead_info: {
    purpose: string | null;
    enquired_about: string | null;
    areas: string[];
    buildings: string[];
    bedrooms: string | null;
    budget: string | null;
    move_in: string | null;
    cheques: string | null;
    furnishing: string | null;
    other: string | null;
    wants_other_options: boolean;
    portal_links: { portal: string; url: string; ref: string | null }[];
  } | null;
}

interface ViewingTask {
  id: string;
  title: string;
  due_at: string;
}

const PORTAL_NAMES: Record<string, string> = { bayut: 'Bayut', propertyfinder: 'Property Finder', dubizzle: 'Dubizzle' };

export function ClientNotes({ contactId }: { contactId: string }) {
  const t = useTranslations('ClientNotes');
  const [notes, setNotes] = useState<Notes | null>(null);
  const [busy, setBusy] = useState(false);
  const [viewings, setViewings] = useState<ViewingTask[]>([]);

  const load = useCallback(async () => {
    const db = createClient();
    const [{ data }, { data: v }] = await Promise.all([
      db.from('contacts').select('ai_summary, ai_summary_at, contact_type, temperature, lead_info').eq('id', contactId).maybeSingle(),
      db.from('tasks').select('id, title, due_at').eq('contact_id', contactId).eq('type', 'viewing').eq('status', 'open')
        .gte('due_at', new Date(Date.now() - 3 * 3600_000).toISOString()).order('due_at').limit(5),
    ]);
    setNotes((data as Notes | null) ?? null);
    setViewings((v ?? []) as ViewingTask[]);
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
      <div className="mt-2">
        <TypePicker key={notes?.contact_type ?? 'none'} contactId={contactId} current={notes?.contact_type ?? null} onSaved={(type) => setNotes((n) => (n ? { ...n, contact_type: type } : n))} />
      </div>
      {notes?.ai_summary ? (
        <>
          <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-foreground">{notes.ai_summary}</p>
          {when && <p className="mt-2 text-[10px] text-muted-foreground">{t('updated', { when })}</p>}
        </>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">{t('empty')}</p>
      )}
      {viewings.length > 0 && (
        <div className="mt-3 space-y-1">
          {viewings.map((v) => (
            <div key={v.id} className="flex items-center gap-1.5 text-xs text-foreground">
              <CalendarClock className="h-3.5 w-3.5 text-primary" />
              <span className="font-medium">
                {new Date(v.due_at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
              </span>
              <span className="truncate">{v.title.replace(/^Viewing: /, '')}</span>
            </div>
          ))}
        </div>
      )}
      {notes?.lead_info && (lookingFor(notes.lead_info).length > 0 || notes.lead_info.portal_links.length > 0) && (
        <div className="mt-3 border-t border-border pt-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            {notes.lead_info.purpose === 'buy' ? t('lead.buying') : notes.lead_info.purpose === 'rent' ? t('lead.renting') : t('lead.lookingFor')}
            {notes.lead_info.wants_other_options && <span className="ml-1 normal-case text-primary">· {t('lead.openToOthers')}</span>}
          </div>
          <p className="mt-1 text-xs text-foreground">{lookingFor(notes.lead_info).join(' · ')}</p>
          {notes.lead_info.portal_links.slice(0, 3).map((l) => (
            <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="mt-1 flex items-center gap-1 text-xs text-primary underline">
              <ExternalLink className="h-3 w-3" /> {t('lead.portal', { portal: PORTAL_NAMES[l.portal] ?? l.portal, ref: l.ref ?? '' })}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function lookingFor(l: NonNullable<Notes['lead_info']>): string[] {
  return [
    l.enquired_about,
    l.bedrooms,
    [...l.buildings, ...l.areas].slice(0, 4).join(', ') || null,
    l.budget,
    l.move_in && `move-in ${l.move_in}`,
    l.cheques,
    l.furnishing,
    l.other,
  ].filter((x): x is string => Boolean(x));
}
