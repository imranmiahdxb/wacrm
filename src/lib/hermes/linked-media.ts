// ============================================================
// Client documents from WhatsApp chats, kept PRIVATE in the client-docs
// bucket (migration 117) and shown in the CRM through /api/hermes/media/…
//   • PDFs and office files: always kept.
//   • Photos: kept only when the AI sees a document in them (title deed,
//     Emirates ID, passport, Ejari, tenancy contract, cheque…). Ordinary
//     photos and all videos stay on his phone and show as "[photo]".
// ============================================================

export const MEDIA_BUCKET = 'client-docs';
export const MEDIA_MAX_BYTES = 16 * 1024 * 1024;
/** Photos are checked on the server; WhatsApp photos are well under this. */
export const PHOTO_MAX_BYTES = 3 * 1024 * 1024;

const DOC_EXT: Record<string, string> = {
  'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
};
const PHOTO_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic' };

/** Documents the reader may upload directly (photos go through the document check instead). */
export function mediaAllowed(mime: string): boolean {
  return mime in DOC_EXT;
}

export function photoAllowed(mime: string): boolean {
  return mime in PHOTO_EXT;
}

/** Pure: where a chat's file goes: <account>/linked/<message id>.<ext>. Null for an unsafe id or type. */
export function mediaPathFor(accountId: string, messageId: string, mime: string): string | null {
  const id = messageId.replace(/[^A-Za-z0-9_-]/g, '');
  const ext = DOC_EXT[mime] ?? PHOTO_EXT[mime];
  if (!id || id.length > 120 || !ext) return null;
  return `${accountId}/linked/${id}.${ext}`;
}

/** The CRM address that shows a stored file to a logged-in member of the account. */
export function mediaUrlFor(path: string): string {
  return `/api/hermes/media/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export type DocKind =
  | 'title_deed' | 'emirates_id' | 'passport' | 'visa' | 'ejari' | 'tenancy_contract' | 'cheque'
  | 'trade_licence' | 'noc' | 'form' | 'other_document' | 'photo';

const DOC_KINDS = new Set<DocKind>(['title_deed', 'emirates_id', 'passport', 'visa', 'ejari', 'tenancy_contract', 'cheque', 'trade_licence', 'noc', 'form', 'other_document', 'photo']);

export const DOC_LABEL: Record<DocKind, string> = {
  title_deed: 'Title deed', emirates_id: 'Emirates ID', passport: 'Passport', visa: 'Visa', ejari: 'Ejari',
  tenancy_contract: 'Tenancy contract', cheque: 'Cheque', trade_licence: 'Trade licence', noc: 'NOC', form: 'Form',
  other_document: 'Document', photo: 'Photo',
};

export const DOC_CHECK_PROMPT = `Is this photo a document? Answer with ONE word from this list:
title_deed, emirates_id, passport, visa, ejari, tenancy_contract, cheque, trade_licence, noc, form, other_document, photo
Use "photo" for anything that is not a document or ID (rooms, buildings, views, people, screenshots of chats, maps, floor plans are "other_document").`;

/** Pure: the model's answer to a document kind (unknown → photo, so it isn't kept). */
export function parseDocKind(raw: string): DocKind {
  const w = raw.trim().toLowerCase().replace(/[^a-z_]/g, ' ').split(/\s+/).find((x) => DOC_KINDS.has(x as DocKind));
  return (w as DocKind | undefined) ?? 'photo';
}
