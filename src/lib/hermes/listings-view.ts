// Pure: units grouped Area → Tower → Bedrooms for the Listings page.

export interface ListingUnit {
  id: string;
  building: string;
  unit_no: string;
  layout: string | null;
  beds: number | null;
  size_sqft: number | null;
  status: string;
  asking_rent: number | null;
  asking_price: number | null;
  furnished: boolean | null;
  listing_stage: string | null;
  tower: { id: string; name: string; area: string | null } | null;
  source?: { id: string; name: string | null; phone: string; contact_type: string | null } | null;
  listing_kind?: 'live' | 'pocket' | null;
  listing_ref?: string | null;
  portal_url?: string | null;
  owner_contact_id?: string | null;
  contact_units: Array<{ role: string; contacts: { id: string; name: string | null; phone: string } | null }>;
}

export const UNSORTED = 'Not sorted yet';
export const AVAILABLE = new Set(['listed', 'vacant', 'off_plan']);

export const areaOf = (u: ListingUnit) => u.tower?.area ?? UNSORTED;
export const bedsLabel = (b: number | null) => (b === null ? 'Beds not known' : b === 0 ? 'Studio' : b >= 4 ? '4+ bed' : `${b} bed`);
const bedsRank = (b: number | null) => (b === null ? 99 : b);

/** Rent or sale: a price set, or a "rent" over 1M (a sale price saved in the rent column). */
export function priceOf(u: ListingUnit): { kind: 'rent' | 'sale'; aed: number } | null {
  if (u.asking_price) return { kind: 'sale', aed: Number(u.asking_price) };
  if (u.asking_rent) return Number(u.asking_rent) > 1_000_000 ? { kind: 'sale', aed: Number(u.asking_rent) } : { kind: 'rent', aed: Number(u.asking_rent) };
  return null;
}

export function areaCounts(units: ListingUnit[]): Array<{ area: string; count: number }> {
  const m = new Map<string, number>();
  for (const u of units) m.set(areaOf(u), (m.get(areaOf(u)) ?? 0) + 1);
  return [...m.entries()].map(([area, count]) => ({ area, count })).sort((a, b) => Number(a.area === UNSORTED) - Number(b.area === UNSORTED) || b.count - a.count);
}

export interface TowerGroup {
  key: string;
  towerId: string | null;
  name: string;
  count: number;
  beds: Array<{ label: string; units: ListingUnit[] }>;
}

export function groupTowers(units: ListingUnit[]): TowerGroup[] {
  const byTower = new Map<string, ListingUnit[]>();
  for (const u of units) {
    const key = u.tower?.id ?? `raw:${u.building.trim().toLowerCase()}`;
    byTower.set(key, [...(byTower.get(key) ?? []), u]);
  }
  return [...byTower.entries()].map(([key, list]) => {
    const byBeds = new Map<number | null, ListingUnit[]>();
    for (const u of list) {
      const b = u.beds === null ? null : Math.min(Math.floor(Number(u.beds)), 4);
      byBeds.set(b, [...(byBeds.get(b) ?? []), u]);
    }
    return {
      key,
      towerId: list[0].tower?.id ?? null,
      name: list[0].tower?.name ?? list[0].building,
      count: list.length,
      beds: [...byBeds.entries()].sort((a, b) => bedsRank(a[0]) - bedsRank(b[0]))
        .map(([b, us]) => ({ label: bedsLabel(b), units: us.sort((x, y) => x.unit_no.localeCompare(y.unit_no, undefined, { numeric: true })) })),
    };
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Who sends him units, most first (agents feeding him stock, owners). */
export function senderCounts(units: ListingUnit[]): Array<{ id: string; name: string; type: string | null; count: number }> {
  const m = new Map<string, { id: string; name: string; type: string | null; count: number }>();
  for (const u of units) {
    if (!u.source) continue;
    const e = m.get(u.source.id) ?? { id: u.source.id, name: u.source.name || `+${u.source.phone.replace(/\D/g, '')}`, type: u.source.contact_type, count: 0 };
    e.count++;
    m.set(u.source.id, e);
  }
  return [...m.values()].sort((a, b) => b.count - a.count);
}

export type Shelf = 'live' | 'pocket' | 'agents' | 'all';

/** Which shelf a unit sits on: live on the portals, his pocket listing, or another agent's stock. */
export function shelfOf(u: ListingUnit): Exclude<Shelf, 'all'> | null {
  if (u.listing_kind === 'live' || u.listing_stage === 'live') return 'live';
  if (u.listing_kind === 'pocket') return 'pocket';
  if (!AVAILABLE.has(u.status)) return null;
  const hasOwner = !!u.owner_contact_id || u.contact_units.some((l) => l.role === 'owner' || l.role === 'poa') || u.source?.contact_type === 'owner';
  if (hasOwner) return 'pocket';
  return u.source?.contact_type === 'agent' ? 'agents' : 'pocket';
}
