'use client';

// ============================================================
// Owners: every unit with its owner(s), all their numbers, tenancy
// end and status. Search by building, unit, name or number; filter to
// tenancies ending soon; import owner spreadsheets (CSV).
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Building2, ChevronLeft, ChevronRight, Loader2, MessageCircle, Phone, Search, Upload } from 'lucide-react';
import { useCan } from '@/hooks/use-can';
import { WhatsAppOwners } from '@/components/owners/whatsapp-owners';

const PAGE_SIZE = 50;
const ENDING_WINDOWS = [0, 30, 60, 90, 120] as const;

interface OwnerContact {
  id: string;
  name: string | null;
  phone: string;
  alt_phones: string[] | null;
  temperature: string | null;
}

interface UnitRow {
  id: string;
  building: string;
  unit_no: string;
  community: string | null;
  beds: number | null;
  size_sqft: number | null;
  status: string;
  current_rent: number | null;
  tenancy_end_date: string | null;
  contact_units: Array<{ role: string; contacts: OwnerContact | null }>;
}

function daysUntil(date: string | null): number | null {
  if (!date) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.now()) / 86400000);
}

function escapeLike(s: string): string {
  return s.replace(/[%_,()\\]/g, ' ').trim();
}

function OwnerDatabase() {
  const t = useTranslations('Owners');
  const supabase = createClient();
  const canImport = useCan('send-messages');
  const fileRef = useRef<HTMLInputElement>(null);

  const [rows, setRows] = useState<UnitRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [endingWithin, setEndingWithin] = useState<(typeof ENDING_WINDOWS)[number]>(0);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    let query = supabase
      .from('units')
      .select(
        'id, building, unit_no, community, beds, size_sqft, status, current_rent, tenancy_end_date, contact_units(role, contacts(id, name, phone, alt_phones, temperature))',
        { count: 'exact' },
      );

    const q = escapeLike(search);
    if (q) {
      const digits = q.replace(/\D/g, '');
      if (digits.length >= 6) {
        // Search by phone: find matching contacts first.
        const { data: people } = await supabase
          .from('contacts')
          .select('id')
          .or(`phone.ilike.%${digits}%,alt_phones.cs.{${digits}}`)
          .limit(200);
        const { data: links } = await supabase
          .from('contact_units')
          .select('unit_id')
          .in('contact_id', (people ?? []).map((p) => p.id))
          .limit(500);
        query = query.in('id', (links ?? []).map((l) => l.unit_id));
      } else {
        const { data: people } = await supabase.from('contacts').select('id').ilike('name', `%${q}%`).limit(200);
        const { data: links } = await supabase
          .from('contact_units')
          .select('unit_id')
          .in('contact_id', (people ?? []).map((p) => p.id))
          .limit(500);
        const ids = (links ?? []).map((l) => l.unit_id);
        const unitFilter = `building.ilike.%${q}%,unit_no.ilike.%${q}%,community.ilike.%${q}%`;
        query = ids.length ? query.or(`${unitFilter},id.in.(${ids.join(',')})`) : query.or(unitFilter);
      }
    }

    if (endingWithin > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const until = new Date(Date.now() + endingWithin * 86400000).toISOString().slice(0, 10);
      query = query.gte('tenancy_end_date', today).lte('tenancy_end_date', until).order('tenancy_end_date', { ascending: true });
    } else {
      query = query.order('building', { ascending: true }).order('unit_no', { ascending: true });
    }

    const { data, count, error } = await query.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
    if (error) {
      toast.error(t('loadError'));
      setRows([]);
    } else {
      setRows((data ?? []) as unknown as UnitRow[]);
      setTotal(count ?? 0);
    }
    setLoading(false);
  }, [supabase, search, endingWithin, page, t]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  async function onImport(file: File) {
    setImporting(true);
    try {
      const res = await fetch(`/api/hermes/owners/import?source=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv' },
        body: await file.text(),
      });
      const json = await res.json();
      if (!res.ok) {
        toast.error(json.error ?? t('importError'));
      } else {
        toast.success(
          t('importDone', {
            rows: json.data.rows,
            created: json.data.contactsCreated,
            units: json.data.units,
            followUps: json.data.followUps,
            skipped: json.data.skipped,
          }),
        );
        setPage(0);
        await load();
      }
    } catch {
      toast.error(t('importError'));
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle', { count: total })}</p>
        </div>
        {canImport && (
          <>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && onImport(e.target.files[0])}
            />
            <Button onClick={() => fileRef.current?.click()} disabled={importing}>
              {importing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
              {t('import')}
            </Button>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-8"
            placeholder={t('searchPlaceholder')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {ENDING_WINDOWS.map((d) => (
            <Button
              key={d}
              size="sm"
              variant={endingWithin === d ? 'default' : 'outline'}
              onClick={() => {
                setEndingWithin(d);
                setPage(0);
              }}
            >
              {d === 0 ? t('allUnits') : t('endingWithin', { days: d })}
            </Button>
          ))}
        </div>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('colUnit')}</TableHead>
              <TableHead>{t('colOwner')}</TableHead>
              <TableHead>{t('colNumbers')}</TableHead>
              <TableHead>{t('colTenancyEnd')}</TableHead>
              <TableHead>{t('colStatus')}</TableHead>
              <TableHead className="text-right">{t('colRent')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center">
                  <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" />
                </TableCell>
              </TableRow>
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                  <Building2 className="mx-auto mb-2 h-6 w-6" />
                  {t('empty')}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((u) => {
                const owners = u.contact_units.filter((l) => l.role === 'owner' || l.role === 'poa').map((l) => l.contacts).filter(Boolean) as OwnerContact[];
                const days = daysUntil(u.tenancy_end_date);
                return (
                  <TableRow key={u.id}>
                    <TableCell>
                      <div className="font-medium">{u.building} {u.unit_no}</div>
                      <div className="text-xs text-muted-foreground">
                        {[u.community, u.beds === null ? null : u.beds === 0 ? t('studio') : t('beds', { count: u.beds }), u.size_sqft ? `${u.size_sqft} sq ft` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </TableCell>
                    <TableCell>
                      {owners.length === 0 ? (
                        <span className="text-muted-foreground">{t('noOwner')}</span>
                      ) : (
                        owners.map((o) => (
                          <div key={o.id}>
                            {o.name ?? t('unnamed')}
                            {o.temperature && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs">{o.temperature}</span>}
                          </div>
                        ))
                      )}
                    </TableCell>
                    <TableCell>
                      {owners.flatMap((o) => [o.phone, ...(o.alt_phones ?? [])]).map((p) => (
                        <div key={p} className="flex items-center gap-2 text-sm">
                          <span className="tabular-nums">+{p.replace(/\D/g, '')}</span>
                          <a href={`tel:+${p.replace(/\D/g, '')}`} aria-label={t('call')} className="text-muted-foreground hover:text-foreground">
                            <Phone className="h-3.5 w-3.5" />
                          </a>
                          <a
                            href={`https://wa.me/${p.replace(/\D/g, '')}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={t('whatsapp')}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      ))}
                    </TableCell>
                    <TableCell>
                      {u.tenancy_end_date ? (
                        <div>
                          <div>{u.tenancy_end_date}</div>
                          {days !== null && days >= 0 && days <= 120 && (
                            <div className={days <= 95 ? 'text-xs font-medium text-red-600' : 'text-xs text-amber-600'}>
                              {t('daysLeft', { days })}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="capitalize">{u.status.replace('_', ' ')}</TableCell>
                    <TableCell className="text-right tabular-nums">{u.current_rent ? u.current_rent.toLocaleString('en-AE') : '—'}</TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{t('pageOf', { page: page + 1, pages })}</span>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label={t('previous')}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label={t('next')}>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{t('importHelp')}</p>
    </div>
  );
}

/** Owners: the ones you deal with on WhatsApp first, then the imported owner database. */
export default function OwnersPage() {
  const [tab, setTab] = useState<'whatsapp' | 'database'>('whatsapp');
  return (
    <div>
      <div className="flex gap-1 border-b px-4 pt-4 sm:px-6">
        {([['whatsapp', 'WhatsApp owners'], ['database', 'Owner database']] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'whatsapp' ? <div className="p-4 sm:p-6"><WhatsAppOwners /></div> : <OwnerDatabase />}
    </div>
  );
}
