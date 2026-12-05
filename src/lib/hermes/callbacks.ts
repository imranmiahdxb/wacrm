/**
 * Smart callback dates.
 *
 * Turns what a contact said ("tenant leaves in 3 months", "renewed",
 * "selling after 12 months", "call me next Tuesday") into a dated next
 * step, with enough lead time to prepare. Pure functions: no I/O, so the
 * rules are easy to test and to tune per account.
 *
 * All dates are calendar days in the account's timezone (default Dubai).
 * Callbacks never land on the Dubai weekend (Sat/Sun); they move to the
 * following Monday.
 */

export type Temperature = 'hot' | 'warm' | 'nurture' | 'cold'

export type CallbackIntent =
  | { kind: 'tenant_leaving'; leaveDate: string }
  | { kind: 'renewed'; tenancyEndDate?: string }
  | { kind: 'selling_later'; saleDate: string }
  | { kind: 'call_on'; date: string; time?: string }
  | { kind: 'tenancy_end'; tenancyEndDate: string }
  | { kind: 'no_clear_answer'; temperature: Temperature }

export interface CallbackRules {
  /** Days before a tenant leaves to call the owner about re-letting. */
  tenantLeavingLeadDays: number
  /** Months after a renewal to call again (before the next expiry). */
  renewedRecheckMonths: number
  /** Check-in cadence (months) while an owner plans to sell later. */
  sellingCheckInMonths: number
  /** Months before the planned sale for the pricing call. */
  sellingPricingLeadMonths: number
  /** First renewal nudge, days before tenancy end (Dubai needs 90 days' notice). */
  tenancyEndFirstNudgeDays: number
  /** Escalation, days before tenancy end. */
  tenancyEndEscalateDays: number
  /** Default follow-up gap by temperature, in days. */
  temperatureDays: Record<Temperature, number>
  /** Default time of day for callbacks, HH:mm. */
  defaultTime: string
  /** Weekend days (0 = Sunday ... 6 = Saturday). */
  weekendDays: number[]
}

export const DEFAULT_CALLBACK_RULES: CallbackRules = {
  tenantLeavingLeadDays: 28,
  renewedRecheckMonths: 10,
  sellingCheckInMonths: 3,
  sellingPricingLeadMonths: 2,
  tenancyEndFirstNudgeDays: 120,
  tenancyEndEscalateDays: 95,
  temperatureDays: { hot: 2, warm: 7, nurture: 30, cold: 90 },
  defaultTime: '10:00',
  weekendDays: [6, 0],
}

export interface CallbackResult {
  /** Calendar date of the callback, YYYY-MM-DD. */
  date: string
  /** Time of day, HH:mm, in the account's timezone. */
  time: string
  /** Short reason Imran sees on the task ("Tenant leaves 1 Mar — line up the new tenancy"). */
  reason: string
  /** True when the ideal date had already passed and the callback was brought forward to today. */
  overdue: boolean
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function parseDate(value: string): Date {
  if (!ISO_DATE.test(value)) throw new Error(`Expected YYYY-MM-DD, got "${value}"`)
  const d = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) throw new Error(`Invalid date "${value}"`)
  return d
}

function fmt(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function addDays(date: string, days: number): string {
  const d = parseDate(date)
  d.setUTCDate(d.getUTCDate() + days)
  return fmt(d)
}

/** Adds calendar months, clamping to the month's last day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: string, months: number): string {
  const d = parseDate(date)
  const day = d.getUTCDate()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(day, lastDay))
  return fmt(d)
}

/** Moves a date forward off the weekend. */
export function skipWeekend(date: string, weekendDays: number[]): string {
  let d = date
  for (let i = 0; i < 7 && weekendDays.includes(parseDate(d).getUTCDay()); i++) {
    d = addDays(d, 1)
  }
  return d
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function humanDate(date: string): string {
  const d = parseDate(date)
  return `${d.getUTCDate()} ${MONTHS.at(d.getUTCMonth())} ${d.getUTCFullYear()}`
}

/**
 * Computes the callback for an intent.
 *
 * @param intent what the contact said, already parsed
 * @param today  today's date in the account's timezone, YYYY-MM-DD
 * @param rules  account rules (defaults to DEFAULT_CALLBACK_RULES)
 */
export function computeCallback(
  intent: CallbackIntent,
  today: string,
  rules: CallbackRules = DEFAULT_CALLBACK_RULES,
): CallbackResult {
  parseDate(today)
  let ideal: string
  let reason: string
  let time = rules.defaultTime

  switch (intent.kind) {
    case 'tenant_leaving': {
      ideal = addDays(intent.leaveDate, -rules.tenantLeavingLeadDays)
      reason = `Tenant leaves ${humanDate(intent.leaveDate)}. Line up the new tenancy.`
      break
    }
    case 'renewed': {
      if (intent.tenancyEndDate) {
        // Call before the next renewal window opens (first nudge rule).
        ideal = addDays(intent.tenancyEndDate, -rules.tenancyEndFirstNudgeDays)
        reason = `Renewed until ${humanDate(intent.tenancyEndDate)}. Check plans before the next renewal.`
      } else {
        ideal = addMonths(today, rules.renewedRecheckMonths)
        reason = 'Renewed. Check plans before the next renewal.'
      }
      break
    }
    case 'selling_later': {
      const pricingCall = addMonths(intent.saleDate, -rules.sellingPricingLeadMonths)
      const nextCheckIn = addMonths(today, rules.sellingCheckInMonths)
      if (nextCheckIn < pricingCall) {
        ideal = nextCheckIn
        reason = `Plans to sell around ${humanDate(intent.saleDate)}. Quarterly check-in with market update.`
      } else {
        ideal = pricingCall
        reason = `Plans to sell around ${humanDate(intent.saleDate)}. Pricing and listing call.`
      }
      break
    }
    case 'call_on': {
      ideal = fmt(parseDate(intent.date))
      if (intent.time) {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(intent.time)) throw new Error(`Expected HH:mm, got "${intent.time}"`)
        time = intent.time
      }
      reason = 'Asked to be called back on this date.'
      // An explicit date the client chose is kept even on a weekend.
      const explicitOverdue = ideal < today
      return {
        date: explicitOverdue ? today : ideal,
        time,
        reason,
        overdue: explicitOverdue,
      }
    }
    case 'tenancy_end': {
      const first = addDays(intent.tenancyEndDate, -rules.tenancyEndFirstNudgeDays)
      const escalate = addDays(intent.tenancyEndDate, -rules.tenancyEndEscalateDays)
      if (today <= first) {
        ideal = first
        reason = `Tenancy ends ${humanDate(intent.tenancyEndDate)}. Talk renewal terms or re-letting (90 days' notice needed).`
      } else {
        ideal = escalate
        reason = `Tenancy ends ${humanDate(intent.tenancyEndDate)}. Notice deadline is close.`
      }
      break
    }
    case 'no_clear_answer': {
      ideal = addDays(today, rules.temperatureDays[intent.temperature])
      reason = `No clear answer. ${intent.temperature} lead follow-up.`
      break
    }
  }

  const overdue = ideal < today
  const date = skipWeekend(overdue ? today : ideal, rules.weekendDays)
  return { date, time, reason, overdue }
}
