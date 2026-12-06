// ============================================================
// The Send list: everything Hermes drafted, for Imran to send himself
// from his phone. Nothing here sends anything — each item opens
// WhatsApp with the message filled in, and he presses send.
//
// Prospecting is sniped, not sprayed: an owner only appears if their
// tenancy has ended or ends within the window, or they came by referral.
// ============================================================

export const PROSPECT_WINDOW_DAYS = 150;
export const PROSPECT_LOOKBACK_DAYS = 365;

export interface SendListRow {
  id: string;
  account_id?: string;
  type: string;
  source: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  priority: number;
  due_at: string;
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    do_not_contact: boolean | null;
    referred_by: string | null;
    data_source: string | null;
  } | null;
  unit: { building: string; unit_no: string; tenancy_end_date: string | null } | null;
}

export interface SendItem {
  taskId: string;
  accountId: string | null;
  contactId: string;
  name: string;
  phone: string;
  why: string;
  draft: string;
  priority: number;
  waLink: string;
  /** Needs-you items: a question about who someone is. */
  whoIs: boolean;
}

export interface SendList {
  needsYou: SendItem[];
  replies: SendItem[];
  followups: SendItem[];
  prospecting: SendItem[];
}

export function firstNameOf(name: string | null): string {
  const first = (name ?? '').trim().split(/\s+/)[0] ?? '';
  return first && /^[\p{L}'-]+$/u.test(first) ? first : 'there';
}

export function waLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '').replace(/^00/, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

function daysFrom(today: Date, isoDate: string): number {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`) - t) / 86400000);
}

function monthYear(isoDate: string): string {
  return new Date(`${isoDate.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function isReferral(c: SendListRow['contact']): boolean {
  return Boolean(c && (c.referred_by?.trim() || c.data_source?.toLowerCase().includes('referral')));
}

/** Ended within the last year, or ending within the window. */
export function tenancyInWindow(endDate: string | null | undefined, today: Date): boolean {
  if (!endDate) return false;
  const d = daysFrom(today, endDate);
  return d >= -PROSPECT_LOOKBACK_DAYS && d <= PROSPECT_WINDOW_DAYS;
}

/**
 * A plain opener in Imran's pattern (first name, "Imran here", the exact
 * unit, one easy question) for when nothing was drafted yet. States only
 * what the data says; he can edit before sending.
 */
export function prospectDraft(
  name: string | null,
  unit: SendListRow['unit'],
  today: Date,
  operatorName = 'Imran',
  referredBy: string | null = null,
): string {
  const hi = `Hi ${firstNameOf(name)}, hope you're well, ${operatorName} here.`;
  const place = unit ? `${unit.building} ${unit.unit_no}`.trim() : null;
  if (referredBy?.trim()) {
    return place
      ? `${hi} ${referredBy.trim()} passed me your number regarding ${place}. Are you planning to lease it out?`
      : `${hi} ${referredBy.trim()} passed me your number. Are you looking to lease or sell anything at the moment?`;
  }
  if (!place) return `${hi} Are you looking to lease or sell anything at the moment?`;
  if (!unit?.tenancy_end_date) return `${hi} Regarding ${place}, are you planning to lease it out?`;
  return daysFrom(today, unit.tenancy_end_date) < 0
    ? `${hi} Regarding ${place}, has the tenant moved out? Is it available for leasing?`
    : `${hi} Regarding ${place}, I believe the tenancy is up in ${monthYear(unit.tenancy_end_date)}. Are you planning to renew or re-lease?`;
}

export function buildSendList(rows: SendListRow[], today = new Date(), operatorName = 'Imran'): SendList {
  const out: SendList = { needsYou: [], replies: [], followups: [], prospecting: [] };
  const seen = new Set<string>();
  const sorted = [...rows].sort((a, b) => a.priority - b.priority || Date.parse(a.due_at) - Date.parse(b.due_at));
  for (const r of sorted) {
    const c = r.contact;
    if (!c?.phone || c.do_not_contact) continue;
    if (r.type === 'approval' && r.source === 'assistant') {
      if (seen.has(`q:${r.id}`)) continue;
      seen.add(`q:${r.id}`);
      out.needsYou.push({
        taskId: r.id, accountId: r.account_id ?? null, contactId: c.id, name: c.name ?? c.phone, phone: c.phone,
        why: r.reason ?? r.title, draft: r.draft_message ?? '', priority: r.priority,
        waLink: waLink(c.phone, r.draft_message ?? ''), whoIs: r.title.startsWith('Who is'),
      });
      continue;
    }
    const isReply = r.source === 'assistant' && r.type === 'whatsapp' && Boolean(r.draft_message);
    const isFollowup = r.type === 'chase' && Boolean(r.draft_message);
    const isProspect = r.type === 'call' && (tenancyInWindow(r.unit?.tenancy_end_date, today) || isReferral(c));
    if (!isReply && !isFollowup && !isProspect) continue;
    // One item per person per section, highest priority first.
    const key = `${isReply ? 'r' : isFollowup ? 'f' : 'p'}:${c.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const draft = r.draft_message?.trim() || prospectDraft(c.name, r.unit, today, operatorName, c.referred_by);
    const item: SendItem = {
      taskId: r.id,
      accountId: r.account_id ?? null,
      contactId: c.id,
      name: c.name ?? c.phone,
      phone: c.phone,
      why: r.reason ?? r.title,
      draft,
      priority: r.priority,
      waLink: waLink(c.phone, draft),
      whoIs: false,
    };
    (isReply ? out.replies : isFollowup ? out.followups : out.prospecting).push(item);
  }
  return out;
}
