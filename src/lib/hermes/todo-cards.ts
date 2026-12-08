// ============================================================
// To-do as cards: one card per person, not one row per action.
// Each card carries what the CRM knows (the "Next step" from the AI
// notes, what they want) and every open action for that person, and the
// cards are ordered by how much they need Imran now.
// Pure: the page loads the rows and renders this.
// ============================================================

export interface LeadBits {
  budget?: string | null;
  move_in?: string | null;
  bedrooms?: string | null;
  enquired_about?: string | null;
}

export interface TodoTask {
  id: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  due_at: string | null;
  priority: number;
  type: string;
  source: string;
  contact_id: string | null;
  /** Set on "Check deal" questions. */
  deal_id?: string | null;
  contact: {
    id: string;
    name: string | null;
    phone: string | null;
    contact_type: string | null;
    temperature: string | null;
    ai_summary: string | null;
    lead_info: LeadBits | null;
    conversations?: { id: string }[] | null;
  } | null;
}

export type Attention = 'needs_you' | 'overdue' | 'today' | 'week' | 'later';

export interface TodoCard {
  key: string;
  name: string;
  phone: string | null;
  contactId: string | null;
  conversationId: string | null;
  contactType: string | null;
  temperature: string | null;
  nextStep: string | null;
  wants: string | null;
  attention: Attention;
  dueAt: string | null;
  tasks: TodoTask[];
}

const RANK: Record<Attention, number> = { needs_you: 0, overdue: 1, today: 2, week: 3, later: 4 };

function dayIn(ms: number, tz: string) {
  return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz });
}

export function taskAttention(t: Pick<TodoTask, 'type' | 'source' | 'due_at' | 'title'>, now: number, tz: string): Attention {
  if (t.type === 'approval') return 'needs_you';
  if (!t.due_at) return 'later';
  const due = Date.parse(t.due_at);
  if (due < now && dayIn(due, tz) !== dayIn(now, tz)) return 'overdue';
  if (dayIn(due, tz) === dayIn(now, tz) || due < now) return 'today';
  if (due - now < 7 * 86400_000) return 'week';
  return 'later';
}

/** The "Next step:" line from the AI notes, or null. */
export function nextStepOf(summary: string | null | undefined): string | null {
  if (!summary) return null;
  const m = summary.match(/^\s*Next step:\s*(.+)$/im);
  return m ? m[1].trim().slice(0, 240) : null;
}

export function wantsOf(lead: LeadBits | null): string | null {
  if (!lead) return null;
  const parts = [lead.enquired_about, lead.bedrooms, lead.budget, lead.move_in && `move-in ${lead.move_in}`].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** "Follow up with Jack Cavanagh" → "Follow up"; the card already says who. */
export function shortTitle(title: string, name: string | null, phone: string | null): string {
  let t = title;
  for (const n of [name, phone].filter(Boolean) as string[]) {
    // Lookahead instead of \b, so names in any script (Павел, محمد) are trimmed too.
    t = t.replace(new RegExp(`\\s*(with|to|from)?\\s*${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s:,.!?])`, 'iu'), '');
  }
  t = t.replace(/\s{2,}/g, ' ').replace(/\s+:/, ':').trim();
  return t.charAt(0).toUpperCase() + t.slice(1) || title;
}

export function buildCards(tasks: TodoTask[], now: number, tz: string): TodoCard[] {
  const byKey = new Map<string, TodoCard>();
  for (const t of tasks) {
    const key = t.contact_id ?? `task:${t.id}`;
    let card = byKey.get(key);
    if (!card) {
      const c = t.contact;
      card = {
        key,
        name: c?.name || c?.phone || t.title,
        phone: c?.phone ?? null,
        contactId: c?.id ?? null,
        conversationId: c?.conversations?.[0]?.id ?? null,
        contactType: c?.contact_type ?? null,
        temperature: c?.temperature ?? null,
        nextStep: nextStepOf(c?.ai_summary),
        wants: wantsOf(c?.lead_info ?? null),
        attention: 'later',
        dueAt: null,
        tasks: [],
      };
      byKey.set(key, card);
    }
    card.tasks.push(t);
  }
  for (const card of byKey.values()) {
    card.tasks.sort((a, b) => RANK[taskAttention(a, now, tz)] - RANK[taskAttention(b, now, tz)] || (a.due_at ? Date.parse(a.due_at) : Infinity) - (b.due_at ? Date.parse(b.due_at) : Infinity));
    card.attention = card.tasks.reduce<Attention>((best, t) => {
      const a = taskAttention(t, now, tz);
      return RANK[a] < RANK[best] ? a : best;
    }, 'later');
    const dated = card.tasks.map((t) => t.due_at).filter((d): d is string => Boolean(d)).sort();
    card.dueAt = dated[0] ?? null;
  }
  const hot = (c: TodoCard) => (c.temperature === 'hot' || c.tasks.some((t) => t.priority === 1) ? 0 : 1);
  return [...byKey.values()].sort(
    (a, b) =>
      RANK[a.attention] - RANK[b.attention] ||
      hot(a) - hot(b) ||
      (a.dueAt ? Date.parse(a.dueAt) : Infinity) - (b.dueAt ? Date.parse(b.dueAt) : Infinity),
  );
}

/** Pure: the job, said plainly (no name repeated, no fire emoji, no "Reply to X:" prefix). */
export function actionLine(title: string, name: string | null, phone: string | null): string {
  let t = shortTitle(title.replace(/^You told .+? you'd /i, "🤝 You said you'd "), name, phone).replace(/🔥\s*/gu, '').replace(/^Reply\s*:\s*/i, '').trim();
  t = t.replace(/\s{2,}/g, ' ');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : title;
}

/** Pure: what they last said, readable even when it was a photo or voice note. */
export function saidLine(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return reason.replace(/\[(message|photo|image|video|document|file|audio|sticker)\]/gi, (_, k: string) =>
    k.toLowerCase() === 'message' ? '(a photo, file or voice note: open the chat)' : `(a ${k.toLowerCase()})`);
}

/** Pure: open their WhatsApp chat, with Hermes's draft typed in when there is one. */
export function waLink(phone: string | null | undefined, draft?: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}${draft ? `?text=${encodeURIComponent(draft)}` : ''}`;
}
