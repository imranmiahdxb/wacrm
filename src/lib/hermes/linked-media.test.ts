import { describe, expect, it } from 'vitest';
import { mediaAllowed, mediaPathFor, mediaUrlFor, parseDocKind, photoAllowed } from './linked-media';
import { cleanLinkedMessages, mediaFields } from './linked-ingest';

const acct = '11111111-2222-3333-4444-555555555555';

describe('mediaPathFor', () => {
  it('puts files under the account with the right extension', () => {
    expect(mediaPathFor(acct, '3EB0A1B2C3', 'application/pdf')).toBe(`${acct}/linked/3EB0A1B2C3.pdf`);
    expect(mediaPathFor(acct, '../../x', 'application/msword')).toBe(`${acct}/linked/x.doc`);
  });
  it('keeps documents only: no photos, videos, audio or zips', () => {
    expect(mediaAllowed('application/pdf')).toBe(true);
    expect(mediaAllowed('image/jpeg')).toBe(false);
    expect(mediaAllowed('video/mp4')).toBe(false);
    expect(mediaAllowed('audio/ogg')).toBe(false);
    expect(mediaAllowed('application/zip')).toBe(false);
    expect(mediaPathFor(acct, 'abc', 'application/zip')).toBeNull();
  });
});

describe('cleanLinkedMessages media', () => {
  const base = { id: 'm1', chat_phone: '971500000001', from_me: false, self: false, kind: 'document', text: 'Burj Crown 2304.pdf', sent_at: '2026-12-07T06:00:00Z' };
  it('keeps a media path inside the linked folder only', () => {
    expect(cleanLinkedMessages([{ ...base, media_path: `${acct}/linked/m1.pdf`, media_mime: 'application/pdf; x=1' }])[0])
      .toMatchObject({ media_path: `${acct}/linked/m1.pdf`, media_mime: 'application/pdf' });
    expect(cleanLinkedMessages([{ ...base, media_path: `${acct}/../secret.pdf` }])[0].media_path).toBeNull();
  });
});

describe('mediaFields', () => {
  it('documents keep their name; photos keep only a real caption', () => {
    expect(mediaFields({ kind: 'document', text: null, file_name: 'Floor plan.pdf', media_mime: 'application/pdf' })).toEqual({ content_type: 'document', content_text: 'Floor plan.pdf' });
    expect(mediaFields({ kind: 'image', text: 'Living room', file_name: null, media_mime: 'image/jpeg' })).toEqual({ content_type: 'image', content_text: 'Living room' });
    expect(mediaFields({ kind: 'video', text: null, file_name: null, media_mime: 'video/mp4' })).toEqual({ content_type: 'video', content_text: null });
  });
});

describe('photos that are documents', () => {
  it('only photo types go to the document check', () => {
    expect(photoAllowed('image/jpeg')).toBe(true);
    expect(photoAllowed('video/mp4')).toBe(false);
    expect(mediaPathFor(acct, 'abc', 'image/jpeg')).toBe(`${acct}/linked/abc.jpg`);
  });
  it('reads the document kind, and anything unclear is just a photo', () => {
    expect(parseDocKind('emirates_id')).toBe('emirates_id');
    expect(parseDocKind('Title_deed.')).toBe('title_deed');
    expect(parseDocKind('I think this is a living room')).toBe('photo');
  });
  it('shows files through the CRM, not a public link', () => {
    expect(mediaUrlFor(`${acct}/linked/a b.pdf`)).toBe(`/api/hermes/media/${acct}/linked/a%20b.pdf`);
  });
});
