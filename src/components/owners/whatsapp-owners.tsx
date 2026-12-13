'use client';

// ============================================================
// Owners you deal with on WhatsApp: each with their units (area,
// tower, beds, status, rent, go-live stage), the last message, your
// next job for them and their deals. Owners who haven't heard from
// you in 10+ days are flagged. Tap a card to open the chat.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, ListTodo, MessageCircle, Search } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Input } from '@/components/ui/input';

const QUIET_DAYS = 10;
const STAGE: Record<string, string> = { offered: 'Owner offered', collecting: 'Collecting docs', ready: 'Ready to go live', live: 'Live' };
const fmt = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M` : `${Math.round(n / 1000)}k`);

interface Unit {
  id: string; building: string; unit_no: string; beds: number | null; status: string; asking_rent: number | null; asking_price: number | null;
  listing_stage: string | null; tenancy_end_date: string | null; tower: { name: string; area: string | null } | null;
}
interface Owner {
  id: string; name: string | null; phone: string; temperature: string | null;
  units: Unit[];
  chat: { id: string; last_message_text: string | null; last_message_at: string | null; unread_count: number | null } | null;
  lastFromHim: string | null;
  job: { title: string; due_at: string | null } | null;
  jobs: number;
  deals: Array<{ title: string; stage: string | null; value: number | null }>;
}

type Filter = 'all' | 'quiet' | 'market' | 'let';

export function WhatsAppOwners() {
  const supabase = createClient();
  const router = useRouter();
  const [owners, setOwners] = useState<Owner[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [now, setNow] = useState(0);

  const load = useCallback(async () => {
    const { data: people } = await supabase.from('contacts')
      .select('id, name, phone, temperature, conversations(id, last_message_text, last_message_at, unread_count)')
      .eq('contact_type', 'owner').eq('ignored', false).limit(500);
    const list = (people ?? []) as unknown as Array<{ id: string; name: string | null; phone: string; temperature: string | null; conversations: Owner['chat'][] }>;
    const ids = list.map((p) => p.id);
    if (!ids.length) { setOwners([]); setLoading(false); return; }
    const unitCols = 'id, building, unit_no, beds, status, asking_rent, asking_price, listing_stage, tenancy_end_date, owner_contact_id, source_contact_id, tower:towers(name, area)';
    const [{ data: owned }, { data: sent }, { data: links }, { data: jobs }, { data: deals }] = await Promise.all([
      supabase.from('units').select(unitCols).in('owner_contact_id', ids).limit(2000),
      supabase.from('units').select(unitCols).in('source_contact_id', ids).limit(2000),
      supabase.from('contact_units').select(`contact_id, units(${unitCols})`).in('contact_id', ids).in('role', ['owner', 'poa']).limit(2000),
      supabase.from('tasks').select('contact_id, title, due_at').in('contact_id', ids).in('status', ['open', 'snoozed']).order('due_at', { ascending: true, nullsFirst: false }).limit(2000),
      supabase.from('deals').select('title, value, contact_id, counterparty_contact_id, stage:pipeline_stages(name)').eq('status', 'open')
        .or(`contact_id.in.(${ids.join(',')}),counterparty_contact_id.in.(${ids.join(',')})`).limit(1000),
    ]);
    const convIds = list.flatMap((p) => (p.conversations ?? []).map((c) => c?.id)).filter(Boolean) as string[];
    const lastHim = new Map<string, string>();
    if (convIds.length) {
      const { data: mine } = await supabase.from('messages').select('conversation_id, created_at').in('conversation_id', convIds).neq('sender_type', 'customer')
        .gte('created_at', new Date(Date.now() - 90 * 86400_000).toISOString()).order('created_at', { ascending: false }).limit(3000);
      for (const m of mine ?? []) if (!lastHim.has(m.conversation_id as string)) lastHim.set(m.conversation_id as string, m.created_at as string);
    }
    type U = Unit & { owner_contact_id: string | null; source_contact_id: string | null };
    const unitsBy = new Map<string, Map<string, Unit>>();
    const add = (cid: string | null, u: U | null) => {
      if (!cid || !u) return;
      const m = unitsBy.get(cid) ?? new Map<string, Unit>();
      m.set(u.id, u);
      unitsBy.set(cid, m);
    };
    for (const u of (owned ?? []) as unknown as U[]) add(u.owner_contact_id, u);
    for (const u of (sent ?? []) as unknown as U[]) add(u.source_contact_id, u);
    for (const l of (links ?? []) as unknown as Array<{ contact_id: string; units: U | null }>) add(l.contact_id, l.units);
    setOwners(list.map((p) => {
      const chats = (p.conversations ?? []).filter(Boolean) as NonNullable<Owner['chat']>[];
      const chat = chats.sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))[0] ?? null;
      const mine = (jobs ?? []).filter((j) => j.contact_id === p.id);
      const theirDeals = ((deals ?? []) as unknown as Array<{ title: string; value: number | null; contact_id: string; counterparty_contact_id: string | null; stage: { name: string } | null }>)
        .filter((d) => d.contact_id === p.id || d.counterparty_contact_id === p.id)
        .map((d) => ({ title: d.title, stage: d.stage?.name ?? null, value: d.value }));
      return {
        id: p.id, name: p.name, phone: p.phone, temperature: p.temperature, chat,
        units: [...(unitsBy.get(p.id)?.values() ?? [])],
        lastFromHim: chats.map((c) => lastHim.get(c.id)).filter(Boolean).sort().pop() ?? null,
        job: mine[0] ? { title: mine[0].title as string, due_at: mine[0].due_at as string | null } : null,
        jobs: mine.length,
        deals: theirDeals,
      };
    }));
    setNow(Date.now());
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  const quiet = useCallback((o: Owner) => !o.lastFromHim || now - Date.parse(o.lastFromHim) > QUIET_DAYS * 86400_000, [now]);
  const onMarket = (o: Owner) => o.units.some((u) => ['listed', 'vacant', 'off_plan'].includes(u.status));
  const counts = useMemo(() => ({
    all: owners.length, quiet: owners.filter((o) => quiet(o) && onMarket(o)).length,
    market: owners.filter(onMarket).length, let: owners.filter((o) => o.units.some((u) => u.status === 'occupied' || u.status === 'let')).length,
  }), [owners, quiet]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return owners
      .filter((o) => filter === 'all' || (filter === 'quiet' ? quiet(o) && onMarket(o) : filter === 'market' ? onMarket(o) : o.units.some((u) => u.status === 'occupied' || u.status === 'let')))
      .filter((o) => !term || `${o.name ?? ''} ${o.phone} ${o.units.map((u) => `${u.tower?.name ?? u.building} ${u.unit_no}`).join(' ')}`.toLowerCase().includes(term))
      .sort((a, b) => (b.chat?.last_message_at ?? '').localeCompare(a.chat?.last_message_at ?? ''));
  }, [owners, q, filter, quiet]);
  const ago = (iso: string | null | undefined) => {
    if (!iso || !now) return null;
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
    return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
  };
  const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['quiet', `Need an update`], ['market', 'Unit on the market'], ['let', 'Let / tenanted']];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Owner, number, tower or unit" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" onClick={() => setFilter(k)}
            className={`rounded-full border px-3 py-1 text-sm ${filter === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
            {label} <span className="opacity-70">{counts[k]}</span>
          </button>
        ))}
      </div>
      {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : shown.length === 0 ? (
        <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">No owners here yet. Mark a chat as Owner and it appears here.</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {shown.map((o) => {
            const needs = quiet(o) && onMarket(o);
            return (
              <article key={o.id} role="button" tabIndex={0}
                onClick={() => (o.chat ? router.push(`/inbox?c=${o.chat.id}`) : window.open(`https://wa.me/${o.phone.replace(/\D/g, '')}`, '_blank'))}
                className={`cursor-pointer rounded-lg border bg-card p-4 shadow-sm transition hover:shadow-md ${needs ? 'border-amber-400' : ''}`}>
                <header className="flex flex-wrap items-baseline gap-2">
                  <h3 className="font-semibold">{o.temperature === 'hot' ? '🔥 ' : ''}{o.name || `+${o.phone.replace(/\D/g, '')}`}</h3>
                  {needs && <span className="rounded bg-amber-100 px-1.5 text-[11px] text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">No update from you in {o.lastFromHim ? ago(o.lastFromHim) : `${QUIET_DAYS}d+`}</span>}
                  <span className="ml-auto text-xs text-muted-foreground">{o.jobs ? `${o.jobs} job${o.jobs > 1 ? 's' : ''}` : ''}</span>
                </header>
                {o.units.length > 0 ? (
                  <ul className="mt-2 space-y-1 text-sm">
                    {o.units.slice(0, 6).map((u) => {
                      const price = u.asking_price ? `${fmt(Number(u.asking_price))} sale` : u.asking_rent ? (Number(u.asking_rent) > 1_000_000 ? `${fmt(Number(u.asking_rent))} sale` : `${fmt(Number(u.asking_rent))}/yr`) : null;
                      return (
                        <li key={u.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="font-medium">{u.tower?.name ?? u.building} {u.unit_no}</span>
                          {u.tower?.area && <span className="text-xs text-muted-foreground">{u.tower.area}</span>}
                          {u.beds !== null && <span className="text-xs text-muted-foreground">{u.beds === 0 ? 'Studio' : `${u.beds} bed`}</span>}
                          {price && <span className="text-xs">{price}</span>}
                          <span className="rounded bg-muted px-1.5 text-[11px] capitalize">{u.status === 'occupied' ? 'let' : u.status.replace('_', ' ')}</span>
                          {u.listing_stage && <span className="rounded bg-primary/10 px-1.5 text-[11px] text-primary">{STAGE[u.listing_stage] ?? u.listing_stage}</span>}
                        </li>
                      );
                    })}
                    {o.units.length > 6 && <li className="text-xs text-muted-foreground">+{o.units.length - 6} more units</li>}
                  </ul>
                ) : <p className="mt-2 text-xs text-muted-foreground">No unit on file yet.</p>}
                {o.deals.length > 0 && (
                  <div className="mt-2 text-xs">{o.deals.map((d) => `${d.stage ?? ''}${d.value ? ` · ${fmt(Number(d.value))}` : ''}: ${d.title}`).join(' | ')}</div>
                )}
                {o.chat?.last_message_text && (
                  <div className="mt-2 flex items-start gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-xs">
                    <MessageCircle className={`mt-0.5 h-3 w-3 shrink-0 ${o.chat.unread_count ? 'text-primary' : 'text-muted-foreground'}`} />
                    <span className="line-clamp-2 flex-1 text-muted-foreground">{o.chat.last_message_text}</span>
                    <span className="shrink-0 text-muted-foreground">{ago(o.chat.last_message_at)}</span>
                  </div>
                )}
                {o.job && (
                  <div className="mt-1.5 flex items-start gap-1.5 text-xs">
                    <ListTodo className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                    <span className="line-clamp-1">{o.job.title.replace(/🔥\s*/gu, '')}</span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
