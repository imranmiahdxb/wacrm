import { describe, expect, it } from 'vitest';
import { columnForStage, dubaiIso, dubaiMonthStart, isAck, replyOwed, sortReplyNow, waitLabel, weighted, type BoardCard } from './board';
import { cleanEnquiryId, stageForColumn } from './board-actions';

const now = Date.parse('2026-12-15T06:00:00Z'); // 10:00 Dubai

describe('replyOwed', () => {
  it('their message last, unanswered', () => expect(replyOwed({ last_inbound_at: '2026-12-14T06:00:00Z', last_reply_at: '2026-12-13T06:00:00Z', last_message_text: 'Is it available?' }, now)).toBe(true));
  it('he answered after', () => expect(replyOwed({ last_inbound_at: '2026-12-14T06:00:00Z', last_reply_at: '2026-12-14T07:00:00Z' }, now)).toBe(false));
  it('cleared as handled', () => expect(replyOwed({ last_inbound_at: '2026-12-14T06:00:00Z', reply_cleared_at: '2026-12-14T08:00:00Z', last_message_text: 'Call me' }, now)).toBe(false));
  it('cleared before a new message comes back', () => expect(replyOwed({ last_inbound_at: '2026-12-14T09:00:00Z', reply_cleared_at: '2026-12-14T08:00:00Z', last_message_text: 'Any news?' }, now)).toBe(true));
  it('just thanks', () => expect(replyOwed({ last_inbound_at: '2026-12-14T06:00:00Z', last_message_text: 'Thank you 🙏' }, now)).toBe(false));
  it('older than 30 days', () => expect(replyOwed({ last_inbound_at: '2026-10-01T06:00:00Z', last_message_text: 'Hi' }, now)).toBe(false));
});

describe('isAck', () => {
  it.each(['ok', 'Okay!', 'thanks bro', '👍', 'noted.', 'Thank you so much'])('%s', (t) => expect(isAck(t)).toBe(true));
  it.each(['ok can we view tomorrow?', 'thanks, what about 2 cheques?', 'Hi'])('%s is a real message', (t) => expect(isAck(t)).toBe(false));
});

describe('columns', () => {
  it('maps stages', () => {
    expect(columnForStage('Viewing')).toBe('viewing');
    expect(columnForStage('Offer')).toBe('offer');
    expect(columnForStage('Contract & Ejari')).toBe('agreed');
    expect(columnForStage('MOU / Form F')).toBe('agreed');
    expect(columnForStage('Moved in')).toBe('agreed');
    expect(columnForStage('New enquiry')).toBeNull();
    expect(columnForStage('Listing appointment')).toBeNull();
  });
  it('drops into the right stage per pipeline', () => {
    expect(stageForColumn('rent', 'agreed')).toBe('Agreed');
    expect(stageForColumn('sale', 'agreed')).toBe('MOU / Form F');
  });
});

describe('time', () => {
  it('ISO with Dubai offset', () => expect(dubaiIso('2026-12-15T06:00:00.123Z')).toBe('2026-12-15T10:00:00+04:00'));
  it('month starts at Dubai midnight', () => expect(dubaiMonthStart(new Date('2026-11-30T21:00:00Z')).toISOString()).toBe('2026-11-30T20:00:00.000Z'));
  it('wait label', () => { expect(waitLabel(52.2)).toBe('waiting 2d 4h'); expect(waitLabel(0.5)).toBe('waiting 30m'); });
});

const card = (o: Partial<BoardCard>): BoardCard => ({ id: 'x', deal_id: null, contact_id: null, conversation_id: null, column: 'reply_now', stage: null, pipeline: null, name: 'A', phone: null, contact_type: null, unit: null, value: null, est_commission: 0, last_msg_text: null, last_msg_at: null, last_msg_from: null, wait_hours: null, next_action: null, next_action_due: null, salesforce_enquiry_id: null, amount_received: null, paid_at: null, ...o });

describe('money', () => {
  it('Reply Now: commission first, then wait', () => {
    const list = [card({ id: 'a', est_commission: 0, wait_hours: 90 }), card({ id: 'b', est_commission: 5000, wait_hours: 1 }), card({ id: 'c', est_commission: 5000, wait_hours: 30 })];
    expect(list.sort(sortReplyNow).map((c) => c.id)).toEqual(['c', 'b', 'a']);
  });
  it('weights agreed 80% and offer 40%', () => {
    const cards = [card({ column: 'agreed', est_commission: 10000 }), card({ column: 'offer', est_commission: 10000 }), card({ column: 'paid', est_commission: 10000 })];
    expect(weighted(cards, 'agreed')).toBe(8000);
    expect(weighted(cards, 'offer')).toBe(4000);
  });
  it('Salesforce ids', () => { expect(cleanEnquiryId('e734548')).toBe('E-734548'); expect(() => cleanEnquiryId('abc')).toThrow(); });
});
