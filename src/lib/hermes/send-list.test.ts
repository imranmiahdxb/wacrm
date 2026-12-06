import { describe, expect, it } from 'vitest';
import { buildSendList, prospectDraft, tenancyInWindow, waLink, type SendListRow } from './send-list';
import { isReadOnly } from '@/lib/whatsapp/read-only';

const today = new Date('2026-12-06T08:00:00Z');

function row(p: Partial<SendListRow> & { id: string }): SendListRow {
  return {
    type: 'call',
    source: 'rule',
    title: 'Owner call: tenancy ending',
    reason: null,
    draft_message: null,
    priority: 2,
    due_at: '2026-12-06T05:00:00Z',
    contact: { id: `c-${p.id}`, name: 'Ahmed Khan', phone: '+971501234567', do_not_contact: false, referred_by: null, data_source: null },
    unit: { building: 'Burj Crown', unit_no: '2304', tenancy_end_date: '2027-02-15' },
    ...p,
  };
}

describe('read-only switch', () => {
  it('is on unless sending is explicitly turned on', () => {
    expect(isReadOnly({})).toBe(true);
    expect(isReadOnly({ WHATSAPP_SENDING: '' })).toBe(true);
    expect(isReadOnly({ WHATSAPP_SENDING: 'yes' })).toBe(true);
    expect(isReadOnly({ WHATSAPP_SENDING: 'ON' })).toBe(false);
  });
});

describe('tenancyInWindow', () => {
  it('takes ended-in-the-last-year and ending-within-150-days only', () => {
    expect(tenancyInWindow('2027-02-15', today)).toBe(true);
    expect(tenancyInWindow('2026-10-01', today)).toBe(true);
    expect(tenancyInWindow('2027-09-01', today)).toBe(false);
    expect(tenancyInWindow('2025-06-01', today)).toBe(false);
    expect(tenancyInWindow(null, today)).toBe(false);
  });
});

describe('prospectDraft', () => {
  it('uses his opener and the exact unit', () => {
    expect(prospectDraft('Ahmed Khan', { building: 'Burj Crown', unit_no: '2304', tenancy_end_date: '2027-02-15' }, today))
      .toBe("Hi Ahmed, hope you're well, Imran here. Regarding Burj Crown 2304, I believe the tenancy is up in February 2027. Are you planning to renew or re-lease?");
  });
  it('asks about vacancy once the tenancy has ended', () => {
    expect(prospectDraft('Sara', { building: 'St. Regis', unit_no: '1201', tenancy_end_date: '2026-11-01' }, today)).toContain('has the tenant moved out?');
  });
  it('leads with the referrer', () => {
    expect(prospectDraft('Omar', { building: 'St. Regis', unit_no: '1201', tenancy_end_date: null }, today, 'Imran', 'Christy'))
      .toContain('Christy passed me your number regarding St. Regis 1201');
  });
  it('falls back to "there" for odd names', () => {
    expect(prospectDraft('+971 50 123', null, today)).toMatch(/^Hi there,/);
  });
});

describe('buildSendList', () => {
  it('splits replies, follow-ups and sniped prospects', () => {
    const list = buildSendList([
      row({ id: '1' }),
      row({ id: '2', unit: { building: 'Far Away', unit_no: '1', tenancy_end_date: '2028-01-01' } }),
      row({ id: '3', unit: null, contact: { id: 'c3', name: 'Ref', phone: '0501112222', do_not_contact: false, referred_by: 'Christy', data_source: null } }),
      row({ id: '4', type: 'whatsapp', source: 'assistant', draft_message: 'Yes, viewing at 2pm works', priority: 1 }),
      row({ id: '5', type: 'chase', source: 'assistant', draft_message: 'Any update?' }),
      row({ id: '6', contact: { id: 'c6', name: 'No', phone: '+971500000000', do_not_contact: true, referred_by: null, data_source: null } }),
    ], today);
    expect(list.replies.map((i) => i.taskId)).toEqual(['4']);
    expect(list.followups.map((i) => i.taskId)).toEqual(['5']);
    expect(list.prospecting.map((i) => i.taskId).sort()).toEqual(['1', '3']);
  });

  it('keeps one item per person per section', () => {
    const list = buildSendList([row({ id: 'a', priority: 2 }), row({ id: 'b', priority: 1, contact: row({ id: 'a' }).contact })], today);
    expect(list.prospecting.map((i) => i.taskId)).toEqual(['b']);
  });

  it('builds a WhatsApp link with the message filled in', () => {
    expect(waLink('+971 50 123 4567', 'Hi & bye')).toBe('https://wa.me/971501234567?text=Hi%20%26%20bye');
    expect(waLink('00971501234567', 'x')).toBe('https://wa.me/971501234567?text=x');
  });
});
