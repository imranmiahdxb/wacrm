'use client';

// ============================================================
// Listings: every unit Hermes has picked up, by Area → Tower →
// Bedrooms. Pick an area and work just that patch. A tower in the
// wrong area, or two spellings of one tower, are fixed in one tap.
// ============================================================

import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { MessageCircle, Search } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Input } from '@/components/ui/input';
import { AREAS } from '@/lib/hermes/towers';
import { AVAILABLE, areaCounts, areaOf, groupTowers, priceOf, senderCounts, type ListingUnit, type TowerGroup } from '@/lib/hermes/listings-view';

const STAGE: Record<string, string> = { offered: 'Owner offered', collecting: 'Collecting docs', ready: 'Ready to go live', live: 'Live' };
const fmtAed = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 2 : 0)}M` : `${Math.round(n / 1000)}k`);

export default function ListingsPage() {
  const supabase = createClient();
  const [units, setUnits] = useState<ListingUnit[]>([]);
  const [towers, setTowers] = useState<Array<{ id: string; name: string; area: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [area, setArea] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState('');
  const [sender, setSender] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [{ data }, { data: tw }] = await Promise.all([
      supabase.from('units')
        .select('id, building, unit_no, layout, beds, size_sqft, status, asking_rent, asking_price, furnished, listing_stage, tower:towers(id, name, area), source:contacts!units_source_contact_id_fkey(id, name, phone, contact_type), contact_units(role, contacts(id, name, phone))')
        .order('building').limit(2000),
      supabase.from('towers').select('id, name, area').order('name').limit(1000),
    ]);
    setUnits((data ?? []) as unknown as ListingUnit[]);
    setTowers((tw ?? []) as typeof towers);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    return units.filter((u) => (showAll || AVAILABLE.has(u.status))
      && (!sender || u.source?.id === sender)
      && (!term || `${u.tower?.name ?? ''} ${u.building} ${u.unit_no} ${u.layout ?? ''}`.toLowerCase().includes(term)));
  }, [units, showAll, q, sender]);
  const senders = useMemo(() => senderCounts(units.filter((u) => showAll || AVAILABLE.has(u.status))).filter((x) => x.count >= 2), [units, showAll]);
  const areas = useMemo(() => areaCounts(visible), [visible]);
  const current = area && areas.some((a) => a.area === area) ? area : areas[0]?.area ?? null;
  const groups = useMemo(() => groupTowers(visible.filter((u) => areaOf(u) === current)), [visible, current]);

  async function fix(towerId: string, body: Record<string, string>, ok: string) {
    const res = await fetch(`/api/hermes/towers/${towerId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return toast.error('Could not save');
    toast.success(ok);
    await load();
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-semibold">Listings</h1>
        <p className="text-sm text-muted-foreground">Every unit Hermes picked up, by area, tower and bedrooms. Pick an area to work it.</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input className="pl-8" placeholder="Tower or unit" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Include let and sold
        </label>
      </div>

      {senders.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground">Sent by:</span>
          {senders.slice(0, 12).map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => setSender(sender === x.id ? null : x.id)}
              className={`rounded-full border px-2 py-0.5 ${sender === x.id ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}
            >
              {x.name}{x.type === 'agent' ? ' · agent' : x.type === 'owner' ? ' · owner' : ''} <span className="opacity-70">{x.count}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {areas.map((a) => (
          <button
            key={a.area}
            type="button"
            onClick={() => setArea(a.area)}
            className={`rounded-full border px-3 py-1 text-sm ${a.area === current ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}
          >
            {a.area} <span className="opacity-70">{a.count}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : groups.length === 0 ? (
        <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">No units here yet.</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {groups.map((g) => (
            <TowerCard key={g.key} g={g} towers={towers} onFix={fix} />
          ))}
        </div>
      )}
    </div>
  );
}

function TowerCard({ g, towers, onFix }: {
  g: TowerGroup;
  towers: Array<{ id: string; name: string; area: string | null }>;
  onFix: (towerId: string, body: Record<string, string>, ok: string) => Promise<unknown>;
}) {
  const area = towers.find((t) => t.id === g.towerId)?.area ?? '';
  return (
    <article className="rounded-lg border bg-card p-4 shadow-sm">
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto font-semibold">{g.name} <span className="font-normal text-muted-foreground">· {g.count}</span></h3>
        {g.towerId && (
          <>
            <select
              aria-label="Area"
              className="h-7 rounded border bg-background px-1 text-xs"
              value={area}
              onChange={(e) => void onFix(g.towerId!, { area: e.target.value }, `${g.name} moved to ${e.target.value}`)}
            >
              <option value="" disabled>Area…</option>
              {AREAS.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
            <select
              aria-label="Same tower as"
              className="h-7 max-w-36 rounded border bg-background px-1 text-xs"
              value=""
              onChange={(e) => e.target.value && void onFix(g.towerId!, { merge_into: e.target.value }, `${g.name} merged`)}
            >
              <option value="">Same tower as…</option>
              {towers.filter((t) => t.id !== g.towerId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </>
        )}
      </header>

      <div className="mt-3 space-y-3">
        {g.beds.map((b) => (
          <section key={b.label}>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{b.label} · {b.units.length}</div>
            <ul className="divide-y rounded-md border">
              {b.units.map((u) => {
                const price = priceOf(u);
                const owner = u.contact_units.find((l) => l.role === 'owner' || l.role === 'poa')?.contacts ?? u.source ?? null;
                const viaAgent = u.source && u.source.contact_type === 'agent';
                const digits = (owner?.phone ?? '').replace(/\D/g, '');
                return (
                  <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5 text-sm">
                    <span className="font-medium tabular-nums">{u.layout ? u.layout : u.unit_no}</span>
                    {u.size_sqft ? <span className="text-xs text-muted-foreground">{u.size_sqft.toLocaleString()} sqft</span> : null}
                    {u.furnished !== null && <span className="text-xs text-muted-foreground">{u.furnished ? 'Furnished' : 'Unfurnished'}</span>}
                    {price && <span className="text-xs font-medium">{price.kind === 'rent' ? `${fmtAed(price.aed)}/yr` : `${fmtAed(price.aed)} sale`}</span>}
                    {u.status !== 'listed' && <span className="rounded bg-muted px-1.5 text-[11px] capitalize">{u.status.replace('_', ' ')}</span>}
                    {u.listing_stage && <span className="rounded bg-primary/10 px-1.5 text-[11px] text-primary">{STAGE[u.listing_stage] ?? u.listing_stage}</span>}
                    <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                      {viaAgent ? 'via ' : ''}{owner?.name ?? (owner ? `+${digits}` : '')}
                      {digits.length >= 8 && (
                        <a href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer" aria-label="WhatsApp the owner" className="hover:text-foreground">
                          <MessageCircle className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
}
