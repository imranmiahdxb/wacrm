// ============================================================
// Photos, videos, PDFs and audio from WhatsApp chats, stored in the
// chat-media bucket (public, 16 MB a file) so the CRM chat shows them.
// ============================================================

export const MEDIA_MAX_BYTES = 16 * 1024 * 1024;

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/3gpp': '3gp', 'video/3gp': '3gp', 'video/quicktime': 'mov',
  'application/pdf': 'pdf', 'application/msword': 'doc', 'application/vnd.ms-excel': 'xls', 'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/amr': 'amr',
};

/** The bucket only takes these (see migration 039). */
export function mediaAllowed(mime: string): boolean {
  return mime in EXT;
}

/** Pure: where a chat's file goes: <account>/linked/<message id>.<ext>. Null for an unsafe id. */
export function mediaPathFor(accountId: string, messageId: string, mime: string): string | null {
  const id = messageId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!id || id.length > 120 || !mediaAllowed(mime)) return null;
  return `${accountId}/linked/${id}.${EXT[mime]}`;
}
