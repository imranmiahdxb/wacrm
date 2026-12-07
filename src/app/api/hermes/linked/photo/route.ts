// ============================================================
// POST /api/hermes/linked/photo — a photo from a chat, signed like the
// other reader routes. Body: { account_id, own_phone, message:
// LinkedChatMessage (kind "image"), image_b64, mime }.
// The AI checks whether it's a document (title deed, Emirates ID,
// passport, Ejari, cheque…). Documents are kept privately and shown in
// the chat; ordinary photos are not kept and show as "[photo]".
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { cleanLinkedMessages, ingestLinkedMessages } from '@/lib/hermes/linked-ingest';
import { checkPhotoForDocument } from '@/lib/hermes/doc-check';
import { MEDIA_BUCKET, mediaPathFor, PHOTO_MAX_BYTES, photoAllowed } from '@/lib/hermes/linked-media';

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > Math.ceil(PHOTO_MAX_BYTES * 1.4) + 10_000) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; own_phone?: string; message?: unknown; image_b64?: string; mime?: string };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  const [m] = cleanLinkedMessages([body.message], 1);
  if (!m) return NextResponse.json({ error: 'message is required' }, { status: 400 });

  const db = supabaseAdmin();
  const mime = (body.mime ?? '').split(';')[0].trim().toLowerCase();
  let kept = false;
  let docKind: string | null = null;
  let mediaPath: string | null = null;
  if (typeof body.image_b64 === 'string' && photoAllowed(mime)) {
    const image = Buffer.from(body.image_b64, 'base64');
    if (image.length > 0 && image.length <= PHOTO_MAX_BYTES) {
      const kind = await checkPhotoForDocument(db, body.account_id, image, mime);
      const path = mediaPathFor(body.account_id, m.id, mime);
      if (kind !== 'photo' && path) {
        const { error } = await db.storage.from(MEDIA_BUCKET).upload(path, image, { contentType: mime, upsert: true });
        if (!error) {
          kept = true;
          docKind = kind;
          mediaPath = path;
        } else console.error('[hermes/linked] photo store failed:', error.message);
      }
    }
  }

  try {
    const own = typeof body.own_phone === 'string' ? body.own_phone : null;
    const result = await ingestLinkedMessages(db, body.account_id, [{ ...m, media_path: mediaPath, media_mime: kept ? mime : null, doc_kind: docKind }], own);
    return NextResponse.json({ ok: true, kept, doc_kind: docKind, ...result });
  } catch (err) {
    console.error('[hermes/linked] photo ingest failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
