// ============================================================
// Market feed: classify broker-group posts and match them.
//
//  distress_sale / sale_listing / rent_listing  → match Imran's active
//      buyer and tenant requirements
//  buyer_requirement / tenant_requirement       → match Imran's units
//      (vacant, listed, tenancy ending soon, or an owner who wants to sell)
//
// Classification is done by the account's AI model; parsing and
// matching are pure and tested. The model never decides a deal is
// "below market" on its own: it only reports what the post says
// (e.g. "below OP", "urgent sale", a stated discount).
// ============================================================

export type PostKind = 'distress_sale' | 'sale_listing' | 'rent_listing' | 'buyer_requirement' | 'tenant_requirement' | 'other';

export interface ExtractedPost {
  kind: PostKind;
  buildings: string[];
  communities: string[];
  beds_min: number | null;
  beds_max: number | null;
  price: number | null; // AED: sale price or budget
  annual_rent: number | null; // AED: rent asked or rent budget
  cheques: number | null;
  move_by: string | null; // YYYY-MM-DD
  distress_signals: string[]; // phrases from the post, e.g. "below OP", "urgent", "price drop"
  contact_phone: string | null; // digits only
  summary: string;
}

export function buildMarketPrompt(today: string): string {
  return [
    'You read posts from Dubai real-estate broker WhatsApp groups and extract structured data.',
    `Today is ${today}. Return ONLY JSON:`,
    '{"kind": "distress_sale"|"sale_listing"|"rent_listing"|"buyer_requirement"|"tenant_requirement"|"other",',
    ' "buildings": string[], "communities": string[], "beds_min": number|null, "beds_max": number|null,',
    ' "price": number|null, "annual_rent": number|null, "cheques": number|null, "move_by": "YYYY-MM-DD"|null,',
    ' "distress_signals": string[], "contact_phone": string|null, "summary": string}',
    'Rules:',
    '- distress_sale only when the post itself signals a motivated seller: "urgent", "distress", "below OP/market", "price drop", "must sell", "cash buyer only", a stated discount. Quote those words in distress_signals.',
    '- Prices in AED as plain numbers ("1.9M" = 1900000, "165k" = 165000). Studio = 0 beds. "2BR" = 2.',
    '- buildings: tower or project names (e.g. "Burj Crown", "St Regis Residences"); communities: areas (e.g. "Downtown Dubai", "Business Bay").',
    '- Never invent anything not in the post. Use null or [] when absent.',
    '- summary: one short line, e.g. "2BR Burj Crown, 1.9M, vacant, urgent".',
  ].join('\n');
}

const KINDS: PostKind[] = ['distress_sale', 'sale_listing', 'rent_listing', 'buyer_requirement', 'tenant_requirement', 'other'];

function n(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
}
function strs(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim()).slice(0, 10) : [];
}

export function parseMarketExtraction(text: string): ExtractedPost {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model output');
  const o = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  const kind = KINDS.includes(o.kind as PostKind) ? (o.kind as PostKind) : 'other';
  const phone = typeof o.contact_phone === 'string' ? o.contact_phone.replace(/\D/g, '') : '';
  return {
    kind,
    buildings: strs(o.buildings),
    communities: strs(o.communities),
    beds_min: n(o.beds_min),
    beds_max: n(o.beds_max) ?? n(o.beds_min),
    price: n(o.price),
    annual_rent: n(o.annual_rent),
    cheques: n(o.cheques),
    move_by: typeof o.move_by === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.move_by) ? o.move_by : null,
    distress_signals: strs(o.distress_signals),
    contact_phone: phone.length >= 8 ? phone : null,
    summary: typeof o.summary === 'string' ? o.summary.slice(0, 200) : '',
  };
}

// ------------------------------------------------------------
// Matching
// ------------------------------------------------------------

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Loose place match: "burj crown" ~ "Burj Crown Tower", "St. Regis" ~ "St Regis Residences". */
export function samePlace(a: string, b: string): boolean {
  const x = norm(a);
  const y = norm(b);
  return x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x));
}

function anyPlace(as: string[], bs: string[]): boolean {
  return as.some((a) => bs.some((b) => samePlace(a, b)));
}

function bedsFit(min: number | null, max: number | null, beds: number | null): boolean {
  if (beds === null || (min === null && max === null)) return true;
  return (min === null || beds >= min) && (max === null || beds <= max);
}

export interface RequirementRow {
  id: string;
  kind: 'buy' | 'rent';
  contact_id: string | null;
  buildings: string[];
  communities: string[];
  beds_min: number | null;
  beds_max: number | null;
  budget_max: number | null;
  move_by: string | null;
  label: string; // who it's for, for the alert
}

export interface UnitForMatch {
  id: string;
  building: string;
  unit_no: string;
  community: string | null;
  beds: number | null;
  status: string;
  asking_rent: number | null;
  asking_price: number | null;
  current_rent: number | null;
  tenancy_end_date: string | null;
  owner_label: string;
  owner_sale_interest: boolean;
}

/** A listing or distress post → Imran's requirements it fits (budget allows 5% stretch). */
export function matchListingToRequirements(post: ExtractedPost, reqs: RequirementRow[]): RequirementRow[] {
  const isSale = post.kind === 'distress_sale' || post.kind === 'sale_listing';
  const isRent = post.kind === 'rent_listing';
  if (!isSale && !isRent) return [];
  const beds = post.beds_min;
  const cost = isSale ? post.price : post.annual_rent;
  return reqs.filter((r) => {
    if ((isSale && r.kind !== 'buy') || (isRent && r.kind !== 'rent')) return false;
    const placeOk =
      (r.buildings.length === 0 && r.communities.length === 0) ||
      anyPlace(r.buildings, post.buildings) ||
      anyPlace(r.communities, [...post.communities, ...post.buildings]) ||
      anyPlace(r.buildings, post.communities);
    if (!placeOk) return false;
    if (!bedsFit(r.beds_min, r.beds_max, beds)) return false;
    if (cost !== null && r.budget_max !== null && cost > r.budget_max * 1.05) return false;
    return true;
  });
}

/** A buyer/tenant requirement post → Imran's units that could fit. */
export function matchRequirementToUnits(post: ExtractedPost, units: UnitForMatch[], today: string): UnitForMatch[] {
  const wantsRent = post.kind === 'tenant_requirement';
  const wantsBuy = post.kind === 'buyer_requirement';
  if (!wantsRent && !wantsBuy) return [];
  const places = [...post.buildings, ...post.communities];
  const budget = wantsRent ? post.annual_rent : post.price;
  const soon = new Date(Date.parse(`${(post.move_by ?? today)}T00:00:00Z`) + 45 * 86400000).toISOString().slice(0, 10);
  return units.filter((u) => {
    if (places.length && !anyPlace(places, [u.building, ...(u.community ? [u.community] : [])])) return false;
    if (!bedsFit(post.beds_min, post.beds_max, u.beds)) return false;
    if (wantsRent) {
      const available =
        u.status === 'vacant' || u.status === 'listed' || (u.tenancy_end_date !== null && u.tenancy_end_date >= today && u.tenancy_end_date <= soon);
      if (!available) return false;
      const ask = u.asking_rent ?? u.current_rent;
      if (budget !== null && ask !== null && ask > budget * 1.1) return false;
    } else {
      if (!(u.owner_sale_interest || u.status === 'listed')) return false;
      if (budget !== null && u.asking_price !== null && u.asking_price > budget * 1.1) return false;
    }
    return true;
  });
}

export function formatAlert(x: {
  post: ExtractedPost;
  groupName: string | null;
  senderName: string | null;
  senderPhone: string | null;
  reqMatches: RequirementRow[];
  unitMatches: UnitForMatch[];
}): string | null {
  const { post } = x;
  const from = [x.senderName, x.senderPhone ? `+${x.senderPhone}` : null].filter(Boolean).join(' ');
  const where = x.groupName ? ` in "${x.groupName}"` : '';
  const head =
    post.kind === 'distress_sale'
      ? `Distress deal${where}: ${post.summary}${post.distress_signals.length ? ` (${post.distress_signals.join(', ')})` : ''}`
      : `${post.kind.replace('_', ' ')}${where}: ${post.summary}`;
  const lines: string[] = [];
  if (x.reqMatches.length) {
    lines.push(`Fits ${x.reqMatches.length} of your clients: ${x.reqMatches.slice(0, 5).map((r) => r.label).join(', ')}`);
  }
  if (x.unitMatches.length) {
    lines.push(
      `You have ${x.unitMatches.length} possible unit${x.unitMatches.length > 1 ? 's' : ''}: ${x.unitMatches
        .slice(0, 5)
        .map((u) => `${u.building} ${u.unit_no} (${u.owner_label})`)
        .join(', ')}`,
    );
  }
  if (post.kind !== 'distress_sale' && lines.length === 0) return null; // nothing actionable
  return [head, ...lines, from ? `Posted by ${from}` : null].filter(Boolean).join('\n');
}
