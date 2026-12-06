// ============================================================
// The calendar feed: every open to-do and follow-up with a due time,
// as an .ics calendar Imran subscribes to once (iPhone, Mac or Google
// Calendar). Calendars refresh it on their own, so new follow-ups
// appear and finished ones disappear without him doing anything.
// Pure: the route loads the tasks and serves this text.
// ============================================================

export interface CalendarTask {
  id: string;
  title: string;
  reason: string | null;
  draft_message: string | null;
  due_at: string;
  priority: number;
  type: string;
  contact: { name: string | null; phone: string | null } | null;
}

/** RFC 5545 text escaping. */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Lines over 75 octets are folded (continuation lines start with a space). */
export function fold(line: string): string {
  const out: string[] = [];
  let rest = line;
  while (Buffer.byteLength(rest, 'utf8') > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut), 'utf8') > 75) cut--;
    out.push(rest.slice(0, cut));
    rest = ' ' + rest.slice(cut);
  }
  out.push(rest);
  return out.join('\r\n');
}

export function icsDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

const MINUTES: Record<string, number> = { call: 15, callback: 15, viewing: 60, paperwork: 30 };

export function buildIcs(tasks: CalendarTask[], opts: { appUrl: string; calendarName?: string; now?: Date }): string {
  const stamp = icsDate((opts.now ?? new Date()).toISOString());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hermes CRM//To-do//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(opts.calendarName ?? 'Hermes to-do')}`,
    'X-PUBLISHED-TTL:PT15M',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
  ];
  for (const t of tasks) {
    const who = t.contact?.name || t.contact?.phone || null;
    const summary = `${t.priority === 1 ? '❗ ' : ''}${t.title}${who && !t.title.includes(who) ? ` (${who})` : ''}`;
    const desc = [
      t.reason,
      t.draft_message ? `Draft: ${t.draft_message}` : null,
      t.contact?.phone ? `Phone: ${t.contact.phone}` : null,
      `${opts.appUrl}/todo`,
    ].filter(Boolean).join('\n\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${t.id}@hermes-crm`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(t.due_at)}`,
      `DURATION:PT${MINUTES[t.type] ?? 15}M`,
      fold(`SUMMARY:${icsText(summary)}`),
      fold(`DESCRIPTION:${icsText(desc)}`),
      fold(`URL:${opts.appUrl}/todo`),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      fold(`DESCRIPTION:${icsText(summary)}`),
      'TRIGGER:-PT0M',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}
