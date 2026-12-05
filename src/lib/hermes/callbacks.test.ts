import { describe, expect, it } from 'vitest'
import { addMonths, computeCallback, skipWeekend, DEFAULT_CALLBACK_RULES } from './callbacks'

// 2026-12-07 is a Monday.
const TODAY = '2026-12-07'

describe('date helpers', () => {
  it('clamps month ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
  })

  it('moves Saturday and Sunday to Monday', () => {
    expect(skipWeekend('2026-12-12', [6, 0])).toBe('2026-12-14') // Sat
    expect(skipWeekend('2026-12-13', [6, 0])).toBe('2026-12-14') // Sun
    expect(skipWeekend('2026-12-14', [6, 0])).toBe('2026-12-14') // Mon
  })
})

describe('computeCallback', () => {
  it('tenant leaving: about 4 weeks before move-out', () => {
    const r = computeCallback({ kind: 'tenant_leaving', leaveDate: '2027-03-01' }, TODAY)
    expect(r.date).toBe('2027-02-01') // 28 days before 1 Mar = 1 Feb (Mon)
    expect(r.overdue).toBe(false)
    expect(r.reason).toContain('1 Mar 2027')
  })

  it('tenant leaving soon: brought forward to today, flagged overdue', () => {
    const r = computeCallback({ kind: 'tenant_leaving', leaveDate: '2026-12-20' }, TODAY)
    expect(r.date).toBe(TODAY)
    expect(r.overdue).toBe(true)
  })

  it('renewed with known end date: 120 days before the new end', () => {
    const r = computeCallback({ kind: 'renewed', tenancyEndDate: '2027-12-31' }, TODAY)
    expect(r.date).toBe('2027-09-02') // 120 days before 31 Dec 2027 is Thu 2 Sep
  })

  it('renewed without end date: about 10 months from now', () => {
    const r = computeCallback({ kind: 'renewed' }, TODAY)
    expect(r.date).toBe('2027-10-07')
  })

  it('selling in a year: quarterly check-in first', () => {
    const r = computeCallback({ kind: 'selling_later', saleDate: '2027-12-01' }, TODAY)
    expect(r.date).toBe('2027-03-08') // 7 Mar 2027 is Sunday -> Monday
    expect(r.reason).toContain('check-in')
  })

  it('selling soon: pricing call 2 months before', () => {
    const r = computeCallback({ kind: 'selling_later', saleDate: '2027-03-15' }, TODAY)
    expect(r.date).toBe('2027-01-15')
    expect(r.reason).toContain('Pricing')
  })

  it('call me on a date: keeps the date and time they chose', () => {
    const r = computeCallback({ kind: 'call_on', date: '2026-12-12', time: '16:00' }, TODAY)
    expect(r).toMatchObject({ date: '2026-12-12', time: '16:00', overdue: false })
  })

  it('tenancy end far away: first nudge 120 days before', () => {
    const r = computeCallback({ kind: 'tenancy_end', tenancyEndDate: '2027-06-30' }, TODAY)
    expect(r.date).toBe('2027-03-02')
  })

  it('tenancy end inside 120 days: escalation at 95 days', () => {
    const r = computeCallback({ kind: 'tenancy_end', tenancyEndDate: '2027-03-31' }, TODAY)
    expect(r.date).toBe('2026-12-28') // 95 days before 31 Mar 2027
    expect(r.reason).toContain('Notice deadline')
  })

  it('no clear answer: gap by temperature', () => {
    expect(computeCallback({ kind: 'no_clear_answer', temperature: 'hot' }, TODAY).date).toBe('2026-12-09')
    expect(computeCallback({ kind: 'no_clear_answer', temperature: 'warm' }, TODAY).date).toBe('2026-12-14')
    expect(computeCallback({ kind: 'no_clear_answer', temperature: 'nurture' }, TODAY).date).toBe('2027-01-06')
  })

  it('respects per-account rules', () => {
    const r = computeCallback(
      { kind: 'tenant_leaving', leaveDate: '2027-03-01' },
      TODAY,
      { ...DEFAULT_CALLBACK_RULES, tenantLeavingLeadDays: 42 },
    )
    expect(r.date).toBe('2027-01-18')
  })

  it('rejects malformed dates', () => {
    expect(() => computeCallback({ kind: 'call_on', date: '12/12/2026' }, TODAY)).toThrow()
  })
})
