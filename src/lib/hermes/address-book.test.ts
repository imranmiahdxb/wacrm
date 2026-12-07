import { describe, expect, it } from 'vitest';
import { cleanBook } from './address-book';

describe('cleanBook', () => {
  it('keeps digits-only phones and his names, one per phone', () => {
    expect(cleanBook([{ phone: '+971 50 123 4567', name: ' Swapan  3207 ' }, { phone: '971501234567', name: 'Swapan 3207 owner' }, { phone: '12', name: 'x' }, { phone: '971500000000', name: '' }]))
      .toEqual([{ phone: '971501234567', name: 'Swapan 3207 owner' }]);
    expect(cleanBook('nope')).toEqual([]);
  });
});
