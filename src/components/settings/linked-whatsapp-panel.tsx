'use client';

// ============================================================
// WhatsApp settings when the number is linked through the reader on
// the Mac (no Meta account). Shows the link and how to keep it healthy;
// Meta's Cloud API setup stays tucked away for anyone who wants it.
// ============================================================

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useTranslations } from 'next-intl';
import { PlaybookPanel } from './playbook-panel';
import { AiAccessPanel } from './ai-access-panel';
import { toast } from 'sonner';
import { CheckCircle2, Copy, Smartphone, WifiOff } from 'lucide-react';
import { useReaderStatus } from '@/components/hermes/use-reader-status';
import { WhatsAppConfig } from '@/components/settings/whatsapp-config';

const UPDATE_CMD = 'curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/update-mac.sh | bash';

function since(iso: string | null): string {
  if (!iso) return '–';
  return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function LinkedWhatsAppPanel() {
  const t = useTranslations('LinkedWhatsApp');
  const reader = useReaderStatus();
  const [showMeta, setShowMeta] = useState(false);
  const [backfill, setBackfill] = useState<{ on: boolean; done: number; total: number } | null>(null);
  const [hot, setHot] = useState<boolean | null>(null);

  useEffect(() => {
    const db = createClient();
    const id = setTimeout(async () => {
      const [{ data: s }, { count: total }, { count: done }] = await Promise.all([
        db.from('assistant_settings').select('backfill_enabled, hot_alerts').maybeSingle(),
        db.from('conversations').select('id', { count: 'exact', head: true }),
        db.from('conversations').select('id', { count: 'exact', head: true }).eq('backfill_done', true),
      ]);
      setBackfill({ on: s?.backfill_enabled === true, done: done ?? 0, total: total ?? 0 });
      setHot(s?.hot_alerts !== false);
    }, 0);
    return () => clearTimeout(id);
  }, []);

  async function toggleBackfill(on: boolean) {
    const db = createClient();
    const { data: s } = await db.from('assistant_settings').select('account_id').maybeSingle();
    if (!s) return toast.error(t('failed'));
    const { error } = await db.from('assistant_settings').update({ backfill_enabled: on }).eq('account_id', s.account_id);
    if (error) return toast.error(t('failed'));
    setBackfill((b) => (b ? { ...b, on } : b));
    toast.success(on ? t('backfillOn') : t('backfillOff'));
  }
  async function toggleHot(on: boolean) {
    const db = createClient();
    const { data: s } = await db.from('assistant_settings').select('account_id').maybeSingle();
    if (!s) return toast.error(t('failed'));
    const { error } = await db.from('assistant_settings').update({ hot_alerts: on }).eq('account_id', s.account_id);
    if (error) return toast.error(t('failed'));
    setHot(on);
  }
  const phone = reader.phone ? `+${reader.phone.replace(/\D/g, '')}` : null;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <div className="rounded-lg border p-4">
        <div className="flex items-center gap-3">
          {reader.online ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : <WifiOff className="h-6 w-6 text-amber-600" />}
          <div>
            <div className="font-medium">{reader.online ? t('online') : reader.online === false ? t('offline') : t('checking')}</div>
            <div className="text-sm text-muted-foreground">
              {phone && <span className="mr-3"><Smartphone className="mr-1 inline h-3.5 w-3.5" />{phone}</span>}
              {t('lastSeen', { when: since(reader.seenAt) })}
            </div>
          </div>
        </div>
        {reader.online === false && <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">{t('offlineHelp')}</p>}
      </div>

      <div className="space-y-2 rounded-lg border p-4 text-sm">
        <div className="font-medium">{t('howTitle')}</div>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>{t('how1')}</li>
          <li>{t('how2')}</li>
          <li>{t('how3')}</li>
          <li>{t('how4')}</li>
        </ul>
      </div>

      <PlaybookPanel />
      <AiAccessPanel />

      <div className="space-y-2 rounded-lg border p-4 text-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="font-medium">{t('hotTitle')}</div>
          {hot !== null && (
            <label className="inline-flex cursor-pointer items-center gap-2">
              <span className="text-xs text-muted-foreground">{hot ? t('on') : t('off')}</span>
              <input type="checkbox" className="h-4 w-4" checked={hot} onChange={(e) => void toggleHot(e.target.checked)} />
            </label>
          )}
        </div>
        <p className="text-muted-foreground">{t('hotDesc')}</p>
      </div>

      <div className="space-y-2 rounded-lg border p-4 text-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="font-medium">{t('backfillTitle')}</div>
          {backfill && (
            <label className="inline-flex cursor-pointer items-center gap-2">
              <span className="text-xs text-muted-foreground">{backfill.on ? t('on') : t('off')}</span>
              <input type="checkbox" className="h-4 w-4" checked={backfill.on} onChange={(e) => void toggleBackfill(e.target.checked)} />
            </label>
          )}
        </div>
        <p className="text-muted-foreground">{t('backfillDesc')}</p>
        {backfill?.on && <p className="text-xs text-muted-foreground">{t('backfillProgress', { done: backfill.done, total: backfill.total })}</p>}
      </div>

      <div className="space-y-2 rounded-lg border p-4 text-sm">
        <div className="font-medium">{t('updateTitle')}</div>
        <p className="text-muted-foreground">{t('updateDesc')}</p>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 text-xs">{UPDATE_CMD}</code>
          <button
            type="button"
            className="inline-flex h-8 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted"
            onClick={() => void navigator.clipboard.writeText(UPDATE_CMD).then(() => toast.success(t('copied')))}
          >
            <Copy className="h-3.5 w-3.5" /> {t('copy')}
          </button>
        </div>
      </div>

      <div className="text-sm">
        <button type="button" className="text-muted-foreground underline" onClick={() => setShowMeta((v) => !v)}>
          {showMeta ? t('hideMeta') : t('showMeta')}
        </button>
        {showMeta && (
          <div className="mt-4 rounded-lg border p-4">
            <WhatsAppConfig />
          </div>
        )}
      </div>
    </div>
  );
}
