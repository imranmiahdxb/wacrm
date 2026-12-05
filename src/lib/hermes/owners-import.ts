// ============================================================
// Owner data import: CSV exported from Imran's owner spreadsheets.
//
// Flexible headers ("Owner", "Name", "Mobile", "Phone 2", "Project",
// "Building", "Unit No", "Expiry", "Contract End"...), Dubai phone
// formats (050..., 971..., 00971..., +971..., 5xxxxxxxx), several
// numbers per owner, and dd/mm/yyyy, yyyy-mm-dd or Excel serial dates.
// Pure: the route does the database work.
// ============================================================

export interface OwnerImportRow {
  line: number;
  name: string | null;
  phones: string[]; // digits only, international, first = primary
  email: string | null;
  building: string;
  unitNo: string;
  community: string | null;
  beds: number | null;
  sizeSqft: number | null;
  tenancyEndDate: string | null; // YYYY-MM-DD
  currentRent: number | null;
  status: 'occupied' | 'vacant' | 'listed' | 'let' | 'sold' | 'off_plan' | null;
  notes: string | null;
}

export interface OwnerImportResult {
  rows: OwnerImportRow[];
  skipped: Array<{ line: number; reason: string }>;
}

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, newlines in quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',' || ch === ';' || ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Dubai-aware phone normalisation to international digits, or null. */
export function normalizeOwnerPhone(raw: string): string | null {
  let d = raw.trim();
  if (!d) return null;
  // Excel sometimes turns numbers into 9.71501E+11.
  if (/^\d(\.\d+)?e\+?\d+$/i.test(d)) return null;
  const plus = d.startsWith('+');
  d = d.replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('00')) d = d.slice(2);
  else if (!plus && d.startsWith('0') && d.length === 10) d = `971${d.slice(1)}`; // 05XXXXXXXX
  else if (!plus && /^5\d{8}$/.test(d)) d = `971${d}`; // 5XXXXXXXX
  else if (d.startsWith('9710')) d = `971${d.slice(4)}`; // 97105... typo
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

const HEADERS: Record<keyof Omit<OwnerImportRow, 'line' | 'phones'> | 'phone', RegExp> = {
  name: /^(owner(\s*name)?|name|full\s*name|client|landlord)$/,
  phone: /^(phone|mobile|mob|contact|number|tel|telephone|whatsapp|phone\s*\d|mobile\s*\d|contact\s*\d|number\s*\d|phone\s*number(\s*\d)?)$/,
  email: /^(e-?mail(\s*address)?)$/,
  building: /^(building|project|tower|property|building\s*name|project\s*name)$/,
  unitNo: /^(unit|unit\s*(no|number|#)|apt|apartment(\s*no)?|flat(\s*no)?)$/,
  community: /^(community|area|location|master\s*community|sub\s*community)$/,
  beds: /^(beds?|bedrooms?|br|rooms?|type)$/,
  sizeSqft: /^(size|area\s*\(?sq\.?\s*ft\)?|sqft|size\s*\(?sq\.?\s*ft\)?|bua)$/,
  tenancyEndDate: /^(tenancy\s*end|contract\s*end|end\s*date|expiry(\s*date)?|lease\s*end|ejari\s*end)$/,
  currentRent: /^(rent|current\s*rent|annual\s*rent|rent\s*amount)$/,
  status: /^(status|occupancy)$/,
  notes: /^(notes?|comments?|remarks?)$/,
};

function headerKey(h: string): string | null {
  const k = h.toLowerCase().replace(/[_.]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [field, re] of Object.entries(HEADERS)) if (re.test(k)) return field;
  return null;
}

function num(v: string | undefined): number | null {
  if (!v) return null;
  const studio = /studio/i.test(v);
  if (studio) return 0;
  const n = Number(v.replace(/[^\d.]/g, ''));
  return v.trim() && Number.isFinite(n) && v.replace(/[^\d.]/g, '') ? n : null;
}

export function parseDateCell(v: string | undefined): string | null {
  const s = (v ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/); // Dubai: day first
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s-](\d{2,4})$/);
  if (m) {
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].slice(0, 3).toLowerCase());
    if (month >= 0) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], month + 1, +m[1]);
  }
  if (/^\d{5}$/.test(s)) {
    // Excel serial date (days since 1899-12-30).
    const d = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

function iso(y: number, m: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

const STATUSES = ['occupied', 'vacant', 'listed', 'let', 'sold', 'off_plan'] as const;

function status(v: string | undefined): OwnerImportRow['status'] {
  const s = (v ?? '').toLowerCase().replace(/[\s-]+/g, '_').trim();
  if (!s) return null;
  if (s.startsWith('tenant') || s === 'rented' || s === 'leased') return 'occupied';
  if (s === 'off_plan' || s === 'offplan') return 'off_plan';
  return (STATUSES as readonly string[]).includes(s) ? (s as OwnerImportRow['status']) : null;
}

export function parseOwnerCsv(text: string): OwnerImportResult {
  const table = parseCsv(text);
  if (table.length === 0) return { rows: [], skipped: [] };
  const keys = table[0].map(headerKey);
  if (!keys.includes('building') || !keys.includes('unitNo')) {
    throw new Error('The file needs at least a Building (or Project) column and a Unit column.');
  }

  const rows: OwnerImportRow[] = [];
  const skipped: OwnerImportResult['skipped'] = [];
  for (let r = 1; r < table.length; r++) {
    const cells = table[r];
    const get = (k: string) => {
      const i = keys.indexOf(k);
      return i >= 0 ? cells[i]?.trim() : undefined;
    };
    const phones: string[] = [];
    keys.forEach((k, i) => {
      if (k !== 'phone') return;
      for (const part of (cells[i] ?? '').split(/[/,|;]| or |\n/)) {
        const p = normalizeOwnerPhone(part);
        if (p && !phones.includes(p)) phones.push(p);
      }
    });
    const building = get('building');
    const unitNo = get('unitNo');
    if (!building || !unitNo) {
      skipped.push({ line: r + 1, reason: 'missing building or unit' });
      continue;
    }
    if (phones.length === 0) {
      skipped.push({ line: r + 1, reason: 'no usable phone number' });
      continue;
    }
    rows.push({
      line: r + 1,
      name: get('name') || null,
      phones,
      email: get('email') || null,
      building: building.replace(/\s+/g, ' '),
      unitNo: unitNo.replace(/\s+/g, ' ').replace(/\.0$/, ''),
      community: get('community') || null,
      beds: num(get('beds')),
      sizeSqft: num(get('sizeSqft')) === null ? null : Math.round(num(get('sizeSqft'))!),
      tenancyEndDate: parseDateCell(get('tenancyEndDate')),
      currentRent: num(get('currentRent')),
      status: status(get('status')),
      notes: get('notes') || null,
    });
  }
  return { rows, skipped };
}
