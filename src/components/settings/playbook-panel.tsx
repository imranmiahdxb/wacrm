'use client';

// "How you work": what Hermes has learnt from his messages, and his own rules (which always win).

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';

export function PlaybookPanel() {
  const t = useTranslations('Playbook');
  const [row, setRow] = useState<{ account_id: string; playbook: string | null; playbook_notes: string | null; playbook_at: string | null; learned_rules: string | null } | null>(null);
  const [learnt, setLearnt] = useState('');
  const [notes, setNotes] = useState('');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    void createClient().from('assistant_settings').select('account_id, playbook, playbook_notes, playbook_at, learned_rules').maybeSingle()
      .then(({ data }) => {
        if (!data) return;
        setRow(data as typeof row);
        setNotes((data.playbook_notes as string | null) ?? '');
        setLearnt((data.learned_rules as string | null) ?? '');
      });
  }, []);

  async function save(patch: Record<string, unknown>, ok: string) {
    if (!row) return;
    const { error } = await createClient().from('assistant_settings').update(patch).eq('account_id', row.account_id);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    toast.success(ok);
  }

  if (!row) return null;
  return (
    <div className="space-y-3 rounded-lg border p-4 text-sm">
      <div className="font-medium">{t('title')}</div>
      <p className="text-muted-foreground">{t('desc')}</p>
      <div>
        <div className="mb-1 text-xs font-medium">{t('yourRules')}</div>
        <textarea className="min-h-24 w-full rounded-md border bg-background p-2 text-sm" placeholder={t('rulesPlaceholder')} value={notes} onChange={(e) => setNotes(e.target.value)} />
        <Button size="sm" className="mt-1" onClick={() => void save({ playbook_notes: notes.trim() || null }, t('saved'))}>{t('save')}</Button>
      </div>
      <div>
        <div className="mb-1 text-xs font-medium">Learnt from your corrections</div>
        <p className="mb-1 text-xs text-muted-foreground">Every time you change someone&apos;s type or fix a deal, Hermes writes a rule here and uses it on every chat from then on. Delete a line if it&apos;s wrong.</p>
        <textarea className="min-h-24 w-full rounded-md border bg-background p-2 text-xs" placeholder="Nothing yet. Fix a type or a deal and it appears here." value={learnt} onChange={(e) => setLearnt(e.target.value)} />
        <Button size="sm" variant="outline" className="mt-1" onClick={() => void save({ learned_rules: learnt.trim() || null }, t('saved'))}>{t('save')}</Button>
      </div>
      <div>
        <button type="button" className="text-xs text-primary" onClick={() => setOpen((o) => !o)}>{open ? t('hideLearnt') : t('showLearnt')}</button>
        {open && (
          <pre className="mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 font-sans text-xs leading-relaxed">{row.playbook ?? t('notYet')}</pre>
        )}
        <div className="mt-2">
          <Button size="sm" variant="outline" onClick={() => void save({ playbook_at: null }, t('relearning'))}>{t('relearn')}</Button>
        </div>
      </div>
    </div>
  );
}
