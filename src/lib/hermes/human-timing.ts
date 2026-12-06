// ============================================================
// When a cover-mode reply goes out: at Imran's own pace, not a bot's.
//
// His pace is learned from his real replies (how long after a client's
// message he usually answered). Until there are enough of those, a
// default of a few minutes is used. Typing time is added for longer
// messages, and nothing goes out outside his reply hours: a reply due
// at 2am waits until shortly after his morning start.
// ============================================================

export const MIN_DELAY_MS = 40_000;
export const MAX_DELAY_MS = 30 * 60_000;
const MAX_GAP_MS = 6 * 3600_000;
const MIN_SAMPLES = 5;

export interface MsgTime {
  conversation_id: string;
  sender_type: string;
  created_at: string;
}

/** How long he took to answer: agent message after a customer message, same chat, within 6 hours. */
export function replyDelays(rows: MsgTime[]): number[] {
  const byConv = new Map<string, MsgTime[]>();
  for (const r of rows) {
    const list = byConv.get(r.conversation_id) ?? [];
    list.push(r);
    byConv.set(r.conversation_id, list);
  }
  const out: number[] = [];
  for (const list of byConv.values()) {
    list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    let lastCustomer: number | null = null;
    for (const m of list) {
      const t = Date.parse(m.created_at);
      if (m.sender_type === 'customer') {
        if (lastCustomer === null) lastCustomer = t;
      } else if (lastCustomer !== null) {
        const gap = t - lastCustomer;
        if (gap > 0 && gap <= MAX_GAP_MS) out.push(gap);
        lastCustomer = null;
      }
    }
  }
  return out;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * A delay like his: one of his own real delays (with a little jitter)
 * once there are enough, otherwise 2–8 minutes; plus typing time.
 */
export function pickDelayMs(delays: number[], textLength: number, rand: () => number = Math.random): number {
  const usable = delays.filter((d) => d >= 20_000 && d <= MAX_GAP_MS);
  let base: number;
  if (usable.length >= MIN_SAMPLES) {
    base = usable[Math.min(usable.length - 1, Math.floor(rand() * usable.length))] * (0.85 + rand() * 0.3);
  } else {
    base = (2 + rand() * 6) * 60_000;
  }
  const typing = (Math.min(textLength, 600) / 3.5) * 1000; // ~3.5 characters a second
  return Math.round(Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, base + typing)));
}

/** Minutes since local midnight in a time zone. */
export function localMinutes(d: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

export function hhmmToMinutes(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** Inside his reply hours (start inclusive, end exclusive; windows past midnight work too). */
export function inHours(d: Date, timeZone: string, start: string, end: string): boolean {
  const now = localMinutes(d, timeZone);
  const a = hhmmToMinutes(start);
  const b = hhmmToMinutes(end);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

/** Moves a send time that falls outside his hours to 5–40 minutes after the next start. */
export function fitToHours(d: Date, timeZone: string, start: string, end: string, rand: () => number = Math.random): Date {
  if (inHours(d, timeZone, start, end)) return d;
  const now = localMinutes(d, timeZone);
  const a = hhmmToMinutes(start);
  const untilStart = (a - now + 1440) % 1440 || 1440;
  return new Date(d.getTime() + untilStart * 60_000 + Math.round((5 + rand() * 35) * 60_000));
}

export function scheduleReplyAt(
  now: Date,
  delays: number[],
  textLength: number,
  hours: { timeZone: string; start: string; end: string },
  rand: () => number = Math.random,
): Date {
  const at = new Date(now.getTime() + pickDelayMs(delays, textLength, rand));
  return fitToHours(at, hours.timeZone, hours.start, hours.end, rand);
}
