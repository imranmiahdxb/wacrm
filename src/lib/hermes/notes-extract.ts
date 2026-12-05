// ============================================================
// Turn Imran's free-text call notes (typed or a transcript he shared)
// into key points + a callback intent, using the account's AI model.
//
// The model only extracts. It never invents dates: anything it isn't
// sure about is left out, and the assistant asks Imran instead.
// ============================================================

import type { CallbackIntent } from './callbacks';
import type { CallKeyPoints } from './tasks';

export interface ExtractedNotes {
  summary: string;
  key_points: CallKeyPoints;
  callback: CallbackIntent | null;
  sale_interest: boolean;
}

export function buildExtractionPrompt(today: string): string {
  return [
    'You turn a Dubai real-estate broker\'s call notes into structured key points.',
    `Today is ${today} (Asia/Dubai). Resolve relative dates ("next Tuesday", "in 3 months", "March") against today.`,
    'Return ONLY a JSON object, no prose, with this shape:',
    '{"summary": string (one sentence),',
    ' "key_points": {"motivation"?: string, "budget_or_price"?: string, "timeline"?: string, "objections"?: string, "promises_made"?: string, "next_step"?: string},',
    ' "callback": null | {"kind":"tenant_leaving","leaveDate":"YYYY-MM-DD"} | {"kind":"renewed","tenancyEndDate"?:"YYYY-MM-DD"} | {"kind":"selling_later","saleDate":"YYYY-MM-DD"} | {"kind":"call_on","date":"YYYY-MM-DD","time"?:"HH:mm"} | {"kind":"tenancy_end","tenancyEndDate":"YYYY-MM-DD"} | {"kind":"no_clear_answer","temperature":"hot"|"warm"|"nurture"|"cold"},',
    ' "sale_interest": boolean (true if the owner mentions selling now or later)}',
    'Rules: keep each key point under 25 words, in the broker\'s own terms (e.g. "165k, 2 cheques").',
    'Only include a callback if the notes give or clearly imply a timing. If unsure, use null.',
    'Never include ID numbers, passport numbers or bank details.',
  ].join('\n');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ['motivation', 'budget_or_price', 'timeline', 'objections', 'promises_made', 'next_step'] as const;

export function validCallback(raw: unknown): CallbackIntent | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Record<string, unknown>;
  const d = (k: string) => typeof c[k] === 'string' && ISO_DATE.test(c[k] as string);
  switch (c.kind) {
    case 'tenant_leaving':
      return d('leaveDate') ? { kind: 'tenant_leaving', leaveDate: c.leaveDate as string } : null;
    case 'renewed':
      return { kind: 'renewed', ...(d('tenancyEndDate') ? { tenancyEndDate: c.tenancyEndDate as string } : {}) };
    case 'selling_later':
      return d('saleDate') ? { kind: 'selling_later', saleDate: c.saleDate as string } : null;
    case 'call_on':
      if (!d('date')) return null;
      return {
        kind: 'call_on',
        date: c.date as string,
        ...(typeof c.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(c.time) ? { time: c.time } : {}),
      };
    case 'tenancy_end':
      return d('tenancyEndDate') ? { kind: 'tenancy_end', tenancyEndDate: c.tenancyEndDate as string } : null;
    case 'no_clear_answer':
      return ['hot', 'warm', 'nurture', 'cold'].includes(c.temperature as string)
        ? { kind: 'no_clear_answer', temperature: c.temperature as 'hot' | 'warm' | 'nurture' | 'cold' }
        : null;
    default:
      return null;
  }
}

/** Parses and validates the model's JSON. Throws if there is no usable JSON. */
export function parseExtraction(modelText: string): ExtractedNotes {
  const start = modelText.indexOf('{');
  const end = modelText.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON in model output');
  const obj = JSON.parse(modelText.slice(start, end + 1)) as Record<string, unknown>;

  const kpRaw = (obj.key_points ?? {}) as Record<string, unknown>;
  const key_points: CallKeyPoints = {};
  for (const k of KEYS) {
    if (typeof kpRaw[k] === 'string' && (kpRaw[k] as string).trim()) key_points[k] = (kpRaw[k] as string).trim().slice(0, 300);
  }
  return {
    summary: typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 500) : '',
    key_points,
    callback: validCallback(obj.callback),
    sale_interest: obj.sale_interest === true,
  };
}

/** One-line read-back Imran hears after notes are saved. */
export function readBack(x: ExtractedNotes, callbackLabel: string | null): string {
  const bits = [x.key_points.timeline, x.key_points.budget_or_price, x.key_points.objections].filter(Boolean);
  const core = bits.length ? bits.join('; ') : x.summary || 'Notes saved';
  const cb = callbackLabel ? ` Next: ${callbackLabel}.` : ' No follow-up date yet: when should I bring this back?';
  const sale = x.sale_interest ? ' Flagged sale interest: list it, refer it, or park it?' : '';
  return `Saved: ${core}.${cb}${sale}`;
}
