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
  const [recent, setRecent] = useState<Record<string, { from_me: boolean; text: string; at: string }[]>>({});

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
    const loaded = (data ?? []) as unknown as SendListRow[];
    setRows(loaded);
    if (settings?.operator_name) setOperatorName(settings.operator_name);
    setLoading(false);
    // The last few messages of each chat on the list, so he can see what was said (and that he already replied).
    const contactIds = [...new Set(loaded.map((r) => (r as unknown as { contact?: { id?: string } }).contact?.id).filter(Boolean))] as string[];
    if (contactIds.length) {
      const { data: convs } = await supabase.from('conversations').select('id, contact_id').in('contact_id', contactIds.slice(0, 60));
      const byConv = new Map((convs ?? []).map((c) => [c.id as string, c.contact_id as string]));
      const lists = await Promise.all([...byConv.keys()].map((id) =>
        supabase.from('messages').select('conversation_id, sender_type, content_text, created_at')
          .eq('conversation_id', id).order('created_at', { ascending: false }).limit(4)));
      const out: Record<string, { from_me: boolean; text: string; at: string }[]> = {};
      for (const res of lists) {
        for (const m of (res.data ?? []).reverse()) {
          const cid = byConv.get(m.conversation_id as string);
          if (!cid) continue;
          (out[cid] ??= []).push({ from_me: m.sender_type !== 'customer', text: (m.content_text as string | null) ?? '', at: m.created_at as string });
        }
      }
      setRecent(out);
    }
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
                    {(recent[item.contactId] ?? []).length > 0 && (
                      <div className="mt-2 space-y-1 rounded-md bg-muted/40 p-2 text-sm">
                        {recent[item.contactId].slice(-4).map((m, i) => (
                          <div key={i} className={m.from_me ? 'text-right' : ''}>
                            <span className={`inline-block max-w-[85%] whitespace-pre-line rounded-md px-2 py-1 text-left ${m.from_me ? 'bg-primary/10' : 'bg-background'}`}>
                              <span className="block text-[10px] text-muted-foreground">
                                {m.from_me ? t('you') : item.name} · {new Date(m.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                              </span>
                              {m.text.length > 300 ? `${m.text.slice(0, 300)}…` : m.text}
                            </span>
                          </div>
                        ))}
                        {recent[item.contactId].at(-1)?.from_me && (
                          <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{t('youReplied')}</div>
                        )}
                      </div>
                    )}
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
