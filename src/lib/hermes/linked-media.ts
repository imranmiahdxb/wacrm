// ============================================================
// PDFs and other documents from WhatsApp chats, stored in the chat-media
// bucket (public, 16 MB a file) so the CRM chat shows them. Photos and
// videos are not stored.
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

/**
 * What we keep: documents only (PDFs, Word, Excel, PowerPoint, text). Photos and videos stay on
 * his phone (his choice, to keep storage small); they show in the CRM as "[photo]" / "[video]".
 */
export function mediaAllowed(mime: string): boolean {
  return mime in EXT && !mime.startsWith('image/') && !mime.startsWith('video/') && !mime.startsWith('audio/');
}

/** Pure: where a chat's file goes: <account>/linked/<message id>.<ext>. Null for an unsafe id. */
export function mediaPathFor(accountId: string, messageId: string, mime: string): string | null {
  const id = messageId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!id || id.length > 120 || !mediaAllowed(mime)) return null;
  return `${accountId}/linked/${id}.${EXT[mime]}`;
}
