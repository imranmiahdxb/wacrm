// ============================================================
// POST /api/hermes/linked/media-upload — the reader asks where to put a
// PDF or office document from a chat (photos go through /linked/photo). Signed like the other
// reader routes. Returns a one-time upload URL into the chat-media bucket
// into the PRIVATE client-docs bucket (the file goes straight to storage, not through Vercel), and the path
// to send back with the message.
// Body: { account_id, message_id, mime, size }
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { MEDIA_BUCKET, mediaPathFor, MEDIA_MAX_BYTES, mediaAllowed } from '@/lib/hermes/linked-media';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > 4000) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; message_id?: string; mime?: string; size?: number };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  const mime = (body.mime ?? '').split(';')[0].trim().toLowerCase();
  if (!mediaAllowed(mime)) return NextResponse.json({ error: 'type not stored' }, { status: 415 });
  if (typeof body.size !== 'number' || body.size <= 0 || body.size > MEDIA_MAX_BYTES) return NextResponse.json({ error: 'too big to store' }, { status: 413 });
  const path = mediaPathFor(body.account_id, body.message_id ?? '', mime);
  if (!path) return NextResponse.json({ error: 'bad message_id' }, { status: 400 });

  const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path, { upsert: true });
  if (error || !data) {
    console.error('[hermes/linked] media upload url failed:', error?.message);
    return NextResponse.json({ error: 'storage unavailable' }, { status: 503 });
  }
  return NextResponse.json({ path, url: data.signedUrl });
}
