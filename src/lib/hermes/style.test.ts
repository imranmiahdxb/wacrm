import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { buildStylePairs, exportTextFromFile, parseWhatsAppExport, pickExamples, scrubPersonal } from './style';

const IOS_EXPORT = `[01/12/2026, 16:23:05] Imran Miah: Hi Dana, hope your well, Imran here I'm speaking to Dany regarding his unit 1601 in st regis downtown
[01/12/2026, 16:23:40] Dana: Hello how are you?
[01/12/2026, 16:24:01] Dana: I will arrange a viewing for you
[01/12/2026, 16:25:12] Imran Miah: I'm good thanks 😊
can you send me the title deed please?
[01/12/2026, 16:26:00] Dana: ‎image omitted
[01/12/2026, 16:27:00] Dana: My number is +971 50 123 4567, email dana@example.com
[01/12/2026, 16:28:00] Imran Miah: Perfect, thank you 🙏🏼`;

const ANDROID_EXPORT = `05/12/2026, 9:43 AM - Keria: It is unfurnished
05/12/2026, 9:44 AM - Imran Miah: Can I show it today?`;

describe('parseWhatsAppExport', () => {
  it('reads iPhone exports, multi-line messages and skips media', () => {
    const msgs = parseWhatsAppExport(IOS_EXPORT);
    expect(msgs).toHaveLength(6);
    expect(msgs[3].text).toBe("I'm good thanks 😊\ncan you send me the title deed please?");
    expect(msgs[0].sentAt).toBe('2026-12-01T16:23:00.000Z');
  });

  it('reads Android exports with AM/PM', () => {
    const msgs = parseWhatsAppExport(ANDROID_EXPORT);
    expect(msgs.map((m) => m.sender)).toEqual(['Keria', 'Imran Miah']);
    expect(msgs[1].sentAt).toBe('2026-12-05T09:44:00.000Z');
  });
});

describe('scrubPersonal', () => {
  it('removes numbers, emails, Emirates IDs and link paths', () => {
    expect(scrubPersonal('EID 784-1990-1234567-1 call +971 50 123 4567 or a@b.com see https://pf.ae/x/y?z=1')).toBe(
      'EID [id] call [number] or [email] see https://pf.ae/…',
    );
  });
  it('keeps prices and unit numbers', () => {
    expect(scrubPersonal('1 bed 165k in 2 cheques, unit 1601')).toBe('1 bed 165k in 2 cheques, unit 1601');
  });
});

describe('buildStylePairs', () => {
  it("pairs each of Imran's turns with what was said before, scrubbed", () => {
    const pairs = buildStylePairs(parseWhatsAppExport(IOS_EXPORT), ['Imran']);
    expect(pairs).toHaveLength(3);
    expect(pairs[0]).toMatchObject({ context: null, isOpener: true });
    expect(pairs[1].context).toBe('Hello how are you?\nI will arrange a viewing for you');
    expect(pairs[2].context).toBe('My number is [number], email [email]');
    expect(pairs[2].isOpener).toBe(false);
  });
});

describe('exportTextFromFile', () => {
  it('reads a zipped iPhone export', () => {
    const zip = zipSync({ '_chat.txt': strToU8(ANDROID_EXPORT), 'IMG-001.jpg': new Uint8Array([1, 2, 3]) });
    expect(exportTextFromFile(zip)).toBe(ANDROID_EXPORT);
  });
  it('reads a plain text export', () => {
    expect(exportTextFromFile(strToU8('hello'))).toBe('hello');
  });
});

describe('pickExamples', () => {
  it('prefers relevant pairs and keeps openers', () => {
    const ex = [
      { context: 'is the price negotiable', reply: 'Owner wants 165k, 2 cheques', is_opener: false },
      { context: 'when can I view', reply: 'Can I show it today?', is_opener: false },
      { context: null, reply: 'Hi, Imran here, Samuel passed me your number', is_opener: true },
    ];
    const picked = pickExamples(ex, 'what is the price, any flexibility on cheques?', 2);
    expect(picked[0].reply).toBe('Owner wants 165k, 2 cheques');
    expect(picked).toContain(ex[2]);
  });
});
