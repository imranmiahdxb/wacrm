'use client';

// ============================================================
// Send list: everything Hermes drafted, sent by Imran from his own
// phone. The CRM never sends: "Open in WhatsApp" fills the message in
// and he presses send. Replies first, then follow-ups, then prospects
// (ended or ending tenancies and referrals only).
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  RefreshCw,
  Check,
  Clock,
  Loader2,
  MessageCircle,
  Send,
  X,
} from 'lucide-react';
import {
  buildSendList,
  waLink,
  type SendItem,
  type SendListRow,
} from '@/lib/hermes/send-list';
import { CoverControls } from '@/components/hermes/cover-controls';

const SECTIONS = ['needsYou', 'replies', 'followups', 'prospecting'] as const;
const WHO = ['owner', 'tenant', 'buyer', 'investor', 'agent', 'other'] as const;
type Section = (typeof SECTIONS)[number];

const SELECT =
  'id, account_id, type, source, title, reason, draft_message, priority, due_at, ' +
  'contact:contacts(id, name, phone, do_not_contact, referred_by, data_source), ' +
  'unit:units(building, unit_no, tenancy_end_date)';

export default function SendListPage() {
  const t = useTranslations('SendList');
  const supabase = createClient();
  const [rows, setRows] = useState<SendListRow[]>([]);
  const [operatorName, setOperatorName] = useState('Imran');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data }, { data: settings }] = await Promise.all([
      supabase
        .from('tasks')
        .select(SELECT)
        .eq('status', 'open')
        .in('type', ['whatsapp', 'chase', 'call', 'approval'])
        .lte('due_at', new Date(Date.now() + 86400000).toISOString())
        .order('priority', { ascending: true })
        .order('due_at', { ascending: true })
        .limit(300),
      supabase.from('assistant_settings').select('operator_name').maybeSingle(),
    ]);
    setRows((data ?? []) as unknown as SendListRow[]);
    if (settings?.operator_name) setOperatorName(settings.operator_name);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  const list = useMemo(
    () => buildSendList(rows, new Date(), operatorName),
    [rows, operatorName]
  );

  const textOf = (item: SendItem) => edits[item.taskId] ?? item.draft;

  async function finish(
    item: SendItem,
    action: 'sent' | 'skip' | 'not_interested'
  ) {
    setBusy(item.taskId);
    const now = new Date();
    let error: { message: string } | null = null;
    if (action === 'sent') {
      ({ error } = await supabase
        .from('tasks')
        .update({
          status: 'done',
          completed_at: now.toISOString(),
          sent_by_hand_at: now.toISOString(),
          draft_message: textOf(item),
        })
        .eq('id', item.taskId));
      if (!error) {
        // He sent it himself: nothing automatic goes to this person.
        await supabase
          .from('reply_outbox')
          .update({ status: 'cancelled', error: 'sent by hand' })
          .eq('contact_id', item.contactId)
          .eq('status', 'scheduled');
        // If they don't answer, it comes back in 3 days.
        await supabase.from('tasks').insert({
          account_id: item.accountId,
          contact_id: item.contactId,
          type: 'callback',
          source: 'assistant',
          priority: 2,
          title: t('chaseTitle', { name: item.name }),
          reason: t('chaseReason', { text: textOf(item).slice(0, 120) }),
          due_at: new Date(now.getTime() + 3 * 86400000).toISOString(),
        });
      }
    } else if (action === 'skip') {
      ({ error } = await supabase
        .from('tasks')
        .update({ due_at: new Date(now.getTime() + 86400000).toISOString() })
        .eq('id', item.taskId));
    } else {
      ({ error } = await supabase
        .from('tasks')
        .update({ status: 'cancelled', completed_at: now.toISOString() })
        .eq('id', item.taskId));
      if (!error) {
        await supabase
          .from('contacts')
          .update({ do_not_contact: true })
          .eq('id', item.contactId);
        await supabase
          .from('reply_outbox')
          .update({ status: 'cancelled', error: 'not interested' })
          .eq('contact_id', item.contactId)
          .eq('status', 'scheduled');
      }
    }
    setBusy(null);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    setRows((r) => r.filter((x) => x.id !== item.taskId));
    // Follow-ups booked or closed here go to Google Calendar now (no-op if not connected).
    void fetch('/api/google/calendar/sync', { method: 'POST' }).catch(() => undefined);
  }

  async function answerWho(item: SendItem, type: (typeof WHO)[number]) {
    setBusy(item.taskId);
    const now = new Date().toISOString();
    const { error } = await supabase
      .from('contacts')
      .update({ contact_type: type })
      .eq('id', item.contactId);
    if (!error)
      await supabase
        .from('tasks')
        .update({ status: 'done', completed_at: now })
        .eq('id', item.taskId);
    setBusy(null);
    if (error) {
      toast.error(t('failed'));
      return;
    }
    setRows((r) => r.filter((x) => x.id !== item.taskId));
  }

  async function redraft(item: SendItem) {
    setBusy(item.taskId);
    const res = await fetch(`/api/hermes/contacts/${item.contactId}/redraft`, {
      method: 'POST',
    });
    setBusy(null);
    const body = (await res.json().catch(() => ({}))) as {
      draft?: string | null;
      error?: string;
    };
    if (!res.ok || !body.draft) {
      toast.error(body.error ?? t('failed'));
      return;
    }
    setEdits((m) => {
      const next = { ...m };
      delete next[item.taskId];
      return next;
    });
    setRows((r) =>
      r.map((x) =>
        x.id === item.taskId
          ? { ...x, draft_message: body.draft ?? x.draft_message }
          : x
      )
    );
  }

  async function markDone(item: SendItem) {
    setBusy(item.taskId);
    await supabase
      .from('tasks')
      .update({ status: 'done', completed_at: new Date().toISOString() })
      .eq('id', item.taskId);
    setBusy(null);
    setRows((r) => r.filter((x) => x.id !== item.taskId));
  }

  const total =
    list.needsYou.length +
    list.replies.length +
    list.followups.length +
    list.prospecting.length;

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-muted-foreground text-sm">{t('subtitle')}</p>
      </div>

      <CoverControls />

      {loading ? (
        <Loader2 className="text-muted-foreground mx-auto mt-10 h-5 w-5 animate-spin" />
      ) : total === 0 ? (
        <div className="text-muted-foreground rounded-md border p-10 text-center">
          <Send className="mx-auto mb-2 h-6 w-6" />
          {t('empty')}
        </div>
      ) : (
        SECTIONS.map((section: Section) =>
          list[section].length === 0 ? null : (
            <section key={section} className="space-y-3">
              <h2 className="font-medium">
                {t(`section.${section}`)}{' '}
                <span className="text-muted-foreground">
                  ({list[section].length})
                </span>
              </h2>
              <ul className="space-y-3">
                {list[section].map((item) => (
                  <li key={item.taskId} className="rounded-md border p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{item.name}</span>
                      {item.priority === 1 && (
                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
                          {t('urgent')}
                        </span>
                      )}
                    </div>
                    <div className="text-muted-foreground text-sm">
                      {item.why}
                    </div>
                    {section === 'needsYou' ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {item.whoIs ? (
                          WHO.map((w) => (
                            <Button
                              key={w}
                              size="sm"
                              variant="outline"
                              disabled={busy === item.taskId}
                              onClick={() => void answerWho(item, w)}
                            >
                              {t(`who.${w}`)}
                            </Button>
                          ))
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === item.taskId}
                            onClick={() => void markDone(item)}
                          >
                            <Check className="mr-1 h-3.5 w-3.5" /> {t('done')}
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        <textarea
                          className="bg-background mt-2 w-full rounded-md border p-2 text-sm"
                          rows={3}
                          value={textOf(item)}
                          onChange={(e) =>
                            setEdits((m) => ({
                              ...m,
                              [item.taskId]: e.target.value,
                            }))
                          }
                        />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <a
                            href={waLink(item.phone, textOf(item))}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-primary text-primary-foreground inline-flex h-8 items-center gap-1 rounded-md px-3 text-sm hover:opacity-90"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />{' '}
                            {t('open')}
                          </a>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy === item.taskId}
                            onClick={() => void finish(item, 'sent')}
                          >
                            <Check className="mr-1 h-3.5 w-3.5" /> {t('sent')}
                          </Button>
                          {section === 'replies' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy === item.taskId}
                              onClick={() => void redraft(item)}
                            >
                              <RefreshCw className="mr-1 h-3.5 w-3.5" />{' '}
                              {t('redraft')}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === item.taskId}
                            onClick={() => void finish(item, 'skip')}
                          >
                            <Clock className="mr-1 h-3.5 w-3.5" />{' '}
                            {t('tomorrow')}
                          </Button>
                          {section === 'prospecting' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy === item.taskId}
                              onClick={() =>
                                void finish(item, 'not_interested')
                              }
                            >
                              <X className="mr-1 h-3.5 w-3.5" />{' '}
                              {t('notInterested')}
                            </Button>
                          )}
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )
        )
      )}
    </div>
  );
}
