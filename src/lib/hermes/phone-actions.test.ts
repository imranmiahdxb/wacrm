import { describe, expect, it } from 'vitest';
import { parsePhoneAction, placeOf } from './phone-actions';

describe('parsePhoneAction', () => {
  it('accepts the phone actions', () => {
    expect(parsePhoneAction({ action: 'done' })).toEqual({ action: 'done' });
    expect(parsePhoneAction({ action: 'snooze', hours: 24 })).toEqual({ action: 'snooze', hours: 24 });
    expect(parsePhoneAction({ action: 'reschedule', date: '2026-12-09', time: '17:30' })).toEqual({ action: 'reschedule', date: '2026-12-09', time: '17:30' });
    expect(parsePhoneAction({ action: 'reopen', due_at: '2026-12-09T10:00:00Z' })).toEqual({ action: 'reopen', due_at: '2026-12-09T10:00:00Z' });
    expect(parsePhoneAction({ action: 'reopen', due_at: 'soon' })).toBeNull();
  });
  it('refuses bad times and unknown actions', () => {
    expect(parsePhoneAction({ action: 'reschedule', date: '9 Dec', time: '17:30' })).toBeNull();
    expect(parsePhoneAction({ action: 'confirm_viewing', date: '2026-12-09', time: '25:00' })).toBeNull();
    expect(parsePhoneAction({ action: 'snooze', hours: 0 })).toBeNull();
    expect(parsePhoneAction({ action: 'delete' })).toBeNull();
  });
});

describe('placeOf', () => {
  it('takes the place from viewing titles', () => {
    expect(placeOf('Viewing: Burj Crown 2304')).toBe('Burj Crown 2304');
    expect(placeOf('Confirm viewing time: St Regis 1BR')).toBe('St Regis 1BR');
  });
});
