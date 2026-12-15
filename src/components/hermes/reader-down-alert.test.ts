import { describe, expect, it } from 'vitest';
import { readerDown } from './reader-down-alert';

describe('readerDown', () => {
  const now = Date.parse('2026-12-15T10:00:00Z');
  it('is quiet within 30 minutes', () => expect(readerDown('2026-12-15T09:45:00Z', now)).toBe(false));
  it('alerts after 30 minutes', () => expect(readerDown('2026-12-15T09:20:00Z', now)).toBe(true));
  it('says nothing before the reader ever checked in', () => expect(readerDown(null, now)).toBe(false));
});
