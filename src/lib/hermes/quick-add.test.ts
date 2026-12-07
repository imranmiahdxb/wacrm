import { describe, expect, it } from 'vitest';
import { parseQuickAdd, quickViewingKey } from './quick-add';
import { viewingKey } from './lead-intel';

const id = '0b6c3b1e-1111-4a2b-9c3d-123456789abc';

describe('parseQuickAdd', () => {
  it('takes a viewing, a follow-up and a note', () => {
    expect(parseQuickAdd({ kind: 'viewing', contact_id: id, place: ' Burj Crown 2304 ', date: '2026-12-09', time: '17:00' })).toEqual({ kind: 'viewing', contact_id: id, place: 'Burj Crown 2304', date: '2026-12-09', time: '17:00' });
    expect(parseQuickAdd({ kind: 'followup', text: 'Chase Swapan chiller', date: '2026-12-08', time: '10:00' })).toMatchObject({ kind: 'followup', contact_id: null });
    expect(parseQuickAdd({ kind: 'note', contact_id: id, text: 'Prefers high floor' })).toMatchObject({ kind: 'note' });
  });
  it('refuses missing pieces', () => {
    expect(parseQuickAdd({ kind: 'viewing', place: 'x', date: '2026-12-09', time: '17:00' })).toBeNull();
    expect(parseQuickAdd({ kind: 'note', contact_id: id, text: ' ' })).toBeNull();
    expect(parseQuickAdd({ kind: 'followup', text: 'x', date: 'tomorrow', time: '10:00' })).toBeNull();
  });
});

describe('quickViewingKey', () => {
  it('matches the chat reader, so the AI sees the same viewing', () => {
    expect(quickViewingKey('2026-12-09', 'Burj Crown 2304')).toBe(viewingKey({ date: '2026-12-09', place: 'Burj Crown 2304' }));
  });
});
