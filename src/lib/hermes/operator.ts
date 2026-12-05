// ============================================================
// Operator channel: what Imran types (or dictates) to his assistant
// on WhatsApp. Plain words, forgiving parsing, one action per message.
//
//   next | n | go                → the next action, with a brief
//   done [notes]                 → complete the current task (and log notes)
//   notes: …  / debrief: …       → log call notes on the current contact
//   skip                         → push the current task to tomorrow
//   snooze 2h | 3d | tomorrow    → push the current task
//   how many | count             → how many tasks are due
//   cover me [till 16:00]        → cover mode on
//   i'm back | back              → cover mode off
//   help                         → the list above
//
// Anything else is treated as a note to self and saved as a task for
// later triage, never dropped.
// ============================================================

export type OperatorCommand =
  | { kind: 'next' }
  | { kind: 'done'; notes: string | null }
  | { kind: 'notes'; notes: string }
  | { kind: 'skip' }
  | { kind: 'snooze'; minutes: number }
  | { kind: 'count' }
  | { kind: 'cover'; until: string | null }
  | { kind: 'back' }
  | { kind: 'help' }
  | { kind: 'cover_note'; text: string }
  | { kind: 'style_count' }
  | { kind: 'send'; text: string | null }
  | { kind: 'requirement'; text: string }
  | { kind: 'note_to_self'; text: string };

const clean = (s: string) => s.trim().replace(/\s+/g, ' ');

export function parseOperatorCommand(raw: string): OperatorCommand {
  const text = clean(raw);
  const lower = text.toLowerCase().replace(/[.!?]+$/, '');

  if (/^(next|n|go|next one|what'?s next)$/.test(lower)) return { kind: 'next' };
  if (/^(help|\?|commands)$/.test(lower)) return { kind: 'help' };
  if (/^(how many|count|how many left)$/.test(lower)) return { kind: 'count' };
  if (/^(i'?m back|im back|back|stop cover(ing)?)$/.test(lower)) return { kind: 'back' };
  if (/^skip$/.test(lower)) return { kind: 'skip' };

  const cover = lower.match(/^cover me(?:\s+(?:till|until|to)\s+([0-2]?\d)(?::([0-5]\d))?\s*(am|pm)?)?$/);
  if (cover) {
    if (!cover[1]) return { kind: 'cover', until: null };
    let h = Number(cover[1]);
    const m = cover[2] ?? '00';
    if (cover[3] === 'pm' && h < 12) h += 12;
    if (cover[3] === 'am' && h === 12) h = 0;
    if (h > 23) return { kind: 'note_to_self', text };
    return { kind: 'cover', until: `${String(h).padStart(2, '0')}:${m}` };
  }

  const snooze = lower.match(/^snooze(?:\s+(\d+)\s*(m|min|mins|h|hr|hrs|hours?|d|days?))?$|^snooze (tomorrow)$/);
  if (snooze) {
    if (snooze[3] === 'tomorrow' || !snooze[1]) return { kind: 'snooze', minutes: 24 * 60 };
    const n = Number(snooze[1]);
    const unit = snooze[2];
    const minutes = unit.startsWith('m') ? n : unit.startsWith('h') ? n * 60 : n * 24 * 60;
    return { kind: 'snooze', minutes: Math.min(minutes, 90 * 24 * 60) };
  }

  const send = text.match(/^send\b\s*:?\s*([\s\S]*)$/i);
  if (send) return { kind: 'send', text: send[1].trim() ? send[1].trim() : null };

  const req = text.match(/^(req|looking|wants|requirement)\s*:\s*([\s\S]+)$/i);
  if (req) return { kind: 'requirement', text: req[2].trim() };

  const coverNote = text.match(/^(cover notes?|for cover)\s*:\s*([\s\S]+)$/i);
  if (coverNote) return { kind: 'cover_note', text: coverNote[2].trim() };
  if (/^(style|how well do you know me)$/.test(lower)) return { kind: 'style_count' };

  const done = text.match(/^done\b[\s,:-]*(.*)$/i);
  if (done) return { kind: 'done', notes: done[1] ? done[1] : null };

  const notes = text.match(/^(notes?|debrief)\s*[:,-]\s*(.+)$/i);
  if (notes) return { kind: 'notes', notes: notes[2] };

  return { kind: 'note_to_self', text };
}

export const OPERATOR_HELP = [
  'next: your next call, with a brief',
  'send / send: your words : send the drafted follow-up',
  'done (+ notes): finish it, notes are saved',
  'notes: … : save notes on the current contact',
  'snooze 2h / 3d / tomorrow, or skip',
  'how many: what is due',
  'req: 2BR Burj Crown up to 1.85M : what the contact in focus wants (matched against group deals)',
  'cover me (till 4pm) / back',
  'cover notes: … : facts for cover mode (free slots, prices you are happy to share)',
  'send a WhatsApp chat export: I learn how you write',
].join('\n');
