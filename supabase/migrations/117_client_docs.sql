-- ============================================================
-- 117 — Private store for client documents from WhatsApp chats:
-- title deeds, Emirates IDs, passports, Ejari, tenancy contracts,
-- cheques (photos the AI recognises as documents) and PDFs/office files.
-- PRIVATE bucket with no storage policies: only the server (service role)
-- reads or writes; the CRM shows a file through /api/hermes/media/…,
-- which checks the viewer's account and redirects to a 60-second link.
-- messages.doc_kind records what a stored file is, for the document vault.
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'client-docs', 'client-docs', FALSE, 16777216,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp', 'image/heic',
    'application/pdf', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain'
  ]
)
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

ALTER TABLE messages ADD COLUMN IF NOT EXISTS doc_kind text;
