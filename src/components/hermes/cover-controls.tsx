'use client';

// ============================================================
// Cover mode controls on the Send list: start/stop cover, the
// "Cover mode can reply for me" switch, reply hours, the reader's
// status, and replies waiting to go out (each can be cancelled).
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { ShieldCheck, X } from 'lucide-react';

interface Settings {
  account_id: string;
  cover_send_enabled: boolean;
  cover_until: string | null;
  reply_hours_start: string;
  reply_hours_end: string;
  reader_seen_at: string | null;
  timezone: string;
}

interface Waiting {
  id: string;
  text: string;
  send_after: string;
  contact: { name: string | null; phone: string } | null;
}

function endOfDay(tz: string, end: string): Date {
  // Today at the end of his reply hours, in his time zone.
  const now = new Date();
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const [h, m] = end.split(':').map(Number);
  const target = new Date(local);
  target.setHours(h || 22, m || 0, 0, 0);
  const diff = target.getTime() - local.getTime();
  return new Date(now.getTime() + Math.max(diff, 3600_000));
}

export function CoverControls() {
  const t = useTranslations('SendList.cover');
  const supabase = createClient();
  const [s, setS] = useState<Settings | null>(null);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [saving, setSaving] = useState(false);
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const { data: acct } = await supabase.from('accounts').select('id').limit(1).maybeSingle();
    if (!acct?.id) return;
    const [{ data }, { data: w }] = await Promise.all([
      supabase
        .from('assistant_settings')
        .select('account_id, cover_send_enabled, cover_until, reply_hours_start, reply_hours_end, reader_seen_at, timezone')
        .eq('account_id', acct.id)
        .maybeSingle(),
      supabase
        .from('reply_outbox')
        .select('id, text, send_after, contact:contacts(name, phone)')
        .in('status', ['scheduled', 'sending'])
        .order('send_after', { ascending: true })
        .limit(20),
    ]);
    setS({
      account_id: acct.id as string,
      cover_send_enabled: data?.cover_send_enabled === true,
      cover_until: data?.cover_until ?? null,
      reply_hours_start: String(data?.reply_hours_start ?? '08:30').slice(0, 5),
      reply_hours_end: String(data?.reply_hours_end ?? '22:30').slice(0, 5),
      reader_seen_at: data?.reader_seen_at ?? null,
      timezone: data?.timezone ?? 'Asia/Dubai',
    });
    setWaiting((w ?? []) as unknown as Waiting[]);
    setNow(Date.now());
  }, [supabase]);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [load]);

  async function save(patch: Partial<Settings> & Record<string, unknown>) {
    if (!s) return;
    setSaving(true);
    const { error } = await supabase.from('assistant_settings').upsert({ account_id: s.account_id, ...patch }, { onConflict: 'account_id' });
    setSaving(false);
    if (error) {
      toast.error(t('saveFailed'));
      return;
    }
    await load();
  }

  async function cancel(id: string) {
    await supabase.from('reply_outbox').update({ status: 'cancelled', error: 'cancelled by you' }).eq('id', id).eq('status', 'scheduled');
    await load();
  }

  if (!s) return null;
  const covering = Boolean(s.cover_until && Date.parse(s.cover_until) > now);
  const readerOnline = Boolean(s.reader_seen_at && now - Date.parse(s.reader_seen_at) < 5 * 60_000);
  const fmt = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: s.timezone });

  return (
    <div className="space-y-3 rounded-md border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{covering ? t('coverOn', { until: fmt(s.cover_until!) }) : t('coverOff')}</span>
        {covering ? (
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void save({ cover_until: null, cover_started_at: null })}>
            {t('stop')}
          </Button>
        ) : (
          <>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save({ cover_until: new Date(Date.now() + 3600_000).toISOString(), cover_started_at: new Date().toISOString() })}>
              {t('for1h')}
            </Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save({ cover_until: new Date(Date.now() + 3 * 3600_000).toISOString(), cover_started_at: new Date().toISOString() })}>
              {t('for3h')}
            </Button>
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save({ cover_until: endOfDay(s.timezone, s.reply_hours_end).toISOString(), cover_started_at: new Date().toISOString() })}>
              {t('today')}
            </Button>
          </>
        )}
      </div>

      <label className="flex items-start gap-3">
        <Switch
          checked={s.cover_send_enabled}
          disabled={saving}
          onCheckedChange={(v: boolean) => void save({ cover_send_enabled: v })}
        />
        <span className="text-sm">
          <span className="font-medium">{t('canSend')}</span>
          <span className="block text-muted-foreground">{s.cover_send_enabled ? t('canSendOn') : t('canSendOff')}</span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>{t('hours')}</span>
        <Input type="time" className="h-8 w-28" value={s.reply_hours_start} onChange={(e) => setS({ ...s, reply_hours_start: e.target.value })} onBlur={() => void save({ reply_hours_start: s.reply_hours_start })} />
        <span>–</span>
        <Input type="time" className="h-8 w-28" value={s.reply_hours_end} onChange={(e) => setS({ ...s, reply_hours_end: e.target.value })} onBlur={() => void save({ reply_hours_end: s.reply_hours_end })} />
        <span className={`inline-flex items-center gap-1 ${readerOnline ? 'text-green-600' : 'text-muted-foreground'}`}>
          <ShieldCheck className="h-3.5 w-3.5" /> {readerOnline ? t('readerOn') : t('readerOff')}
        </span>
      </div>

      {waiting.length > 0 && (
        <div className="space-y-1">
          <div className="text-sm font-medium">{t('waiting')}</div>
          <ul className="space-y-1 text-sm">
            {waiting.map((w) => (
              <li key={w.id} className="flex items-start gap-2">
                <span className="shrink-0 tabular-nums text-muted-foreground">{fmt(w.send_after)}</span>
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{w.contact?.name ?? w.contact?.phone}</span>: {w.text}
                </span>
                <Button size="icon" variant="ghost" className="h-6 w-6" aria-label={t('cancel')} onClick={() => void cancel(w.id)}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
