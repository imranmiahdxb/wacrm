import { describe, expect, it } from 'vitest';
import { normalizeOwnerPhone, parseCsv, parseDateCell, parseOwnerCsv } from './owners-import';

describe('normalizeOwnerPhone', () => {
  it.each([
    ['050 123 4567', '971501234567'],
    ['0501234567', '971501234567'],
    ['501234567', '971501234567'],
    ['+971 50 123 4567', '971501234567'],
    ['00971501234567', '971501234567'],
    ['971501234567', '971501234567'],
    ['+44 7700 900123', '447700900123'],
    ['97105 0123 4567', '971501234567'],
  ])('%s', (raw, expected) => {
    expect(normalizeOwnerPhone(raw)).toBe(expected);
  });

  it('rejects junk and Excel scientific notation', () => {
    expect(normalizeOwnerPhone('n/a')).toBeNull();
    expect(normalizeOwnerPhone('12345')).toBeNull();
    expect(normalizeOwnerPhone('9.71501E+11')).toBeNull();
  });
});

describe('parseDateCell', () => {
  it('reads Dubai day-first dates and other common forms', () => {
    expect(parseDateCell('01/03/2027')).toBe('2027-03-01');
    expect(parseDateCell('1-3-27')).toBe('2027-03-01');
    expect(parseDateCell('2027-03-01')).toBe('2027-03-01');
    expect(parseDateCell('1 Mar 2027')).toBe('2027-03-01');
    expect(parseDateCell('46447')).toBe('2027-03-01');
    expect(parseDateCell('31/02/2027')).toBeNull();
    expect(parseDateCell('')).toBeNull();
  });
});

describe('parseCsv', () => {
  it('handles quotes, commas and newlines inside quotes', () => {
    expect(parseCsv('a,"b, c","d ""e"""\n1,"x\ny",3')).toEqual([
      ['a', 'b, c', 'd "e"'],
      ['1', 'x\ny', '3'],
    ]);
  });
});

describe('parseOwnerCsv', () => {
  const csv = [
    'Owner Name,Mobile,Phone 2,Project,Unit No,Beds,Size (sq ft),Expiry,Rent,Status,Notes',
    'Dana Smith,050 123 4567,+44 7700 900123,St Regis Residences,1601,1,780,01/03/2027,"165,000",Tenanted,Prefers WhatsApp',
    'No Phone,,,Burj Crown,2304,2,,,,,',
    'Ahmed,0559876543 / 0501112222,,Burj Crown,,2,,,,,',
    'Studio Owner,0551234567,,Boulevard Point,805.0,Studio,450,,,vacant,',
  ].join('\n');

  it('maps flexible headers, several numbers, dates and status', () => {
    const { rows, skipped } = parseOwnerCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: 'Dana Smith',
      phones: ['971501234567', '447700900123'],
      building: 'St Regis Residences',
      unitNo: '1601',
      beds: 1,
      sizeSqft: 780,
      tenancyEndDate: '2027-03-01',
      currentRent: 165000,
      status: 'occupied',
      notes: 'Prefers WhatsApp',
    });
    expect(rows[1]).toMatchObject({ unitNo: '805', beds: 0, status: 'vacant' });
    expect(skipped).toEqual([
      { line: 3, reason: 'no usable phone number' },
      { line: 4, reason: 'missing building or unit' },
    ]);
  });

  it('explains a missing building or unit column', () => {
    expect(() => parseOwnerCsv('Name,Phone\nA,0501234567')).toThrow(/Building/);
  });
});
