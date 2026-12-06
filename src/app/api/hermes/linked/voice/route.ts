// ============================================================
// POST /api/hermes/linked/voice — a voice note from the reader, signed
// like /linked/ingest. Body: { account_id, own_phone, message:
// LinkedChatMessage (kind "voice"), audio_b64, mime, seconds }.
// Transcribes it, files it in the chat like any message, then brings the
// lead's notes and viewings up to date from what was said.
// ============================================================

import { NextResponse } from 'next/server';
import { verifySignatureHeader } from '@/lib/webhooks/sign';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { cleanLinkedMessages, ingestLinkedMessages } from '@/lib/hermes/linked-ingest';
import { MAX_VOICE_BYTES, transcribeVoice, voiceText } from '@/lib/hermes/voice';
import { refreshClientSummary } from '@/lib/hermes/client-summary';
import { analyzeLead } from '@/lib/hermes/lead-intel';
import { loadSettings } from '@/lib/hermes/assistant';

export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const secret = process.env.HERMES_GROUPS_SECRET?.trim();
  if (!secret || secret.length < 32) return NextResponse.json({ error: 'not configured' }, { status: 503 });
  const raw = await request.text();
  if (raw.length > Math.ceil(MAX_VOICE_BYTES * 1.4) + 10_000) return NextResponse.json({ error: 'too large' }, { status: 413 });
  if (!verifySignatureHeader(request.headers.get('x-hermes-signature') ?? '', raw, secret, Math.floor(Date.now() / 1000))) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 });
  }
  let body: { account_id?: string; own_phone?: string; message?: unknown; audio_b64?: string; mime?: string; seconds?: number };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'bad json' }, { status: 400 });
  }
  if (!body.account_id || !UUID.test(body.account_id)) return NextResponse.json({ error: 'account_id is required' }, { status: 400 });
  const [m] = cleanLinkedMessages([body.message], 1);
  if (!m) return NextResponse.json({ error: 'message is required' }, { status: 400 });

  const db = supabaseAdmin();
  const seconds = typeof body.seconds === 'number' && Number.isFinite(body.seconds) ? body.seconds : null;
  let transcript: string | null = null;
  if (typeof body.audio_b64 === 'string' && body.audio_b64) {
    const audio = Buffer.from(body.audio_b64, 'base64');
    if (audio.length > 0 && audio.length <= MAX_VOICE_BYTES) {
      transcript = await transcribeVoice(db, body.account_id, audio, typeof body.mime === 'string' ? body.mime : 'audio/ogg');
    }
  }
  const text = voiceText(transcript, seconds);

  try {
    const own = typeof body.own_phone === 'string' ? body.own_phone : null;
    const result = await ingestLinkedMessages(db, body.account_id, [{ ...m, kind: 'text', text }], own);

    // A voice note is usually dense: update this lead's notes and viewings from it now.
    if (transcript && !m.self) {
      const digits = m.chat_phone.replace(/\D/g, '');
      const { data: contact } = await db.from('contacts').select('id, contact_type')
        .eq('account_id', body.account_id).in('phone', [digits, `+${digits}`]).limit(1).maybeSingle();
      if (contact && contact.contact_type !== 'other') {
        const { data: conv } = await db.from('conversations').select('id').eq('account_id', body.account_id).eq('contact_id', contact.id)
          .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        if (conv) {
          const s = await loadSettings(db, body.account_id);
          const o = { operatorName: s.operator_name, timezone: s.timezone };
          await refreshClientSummary(db, body.account_id, contact.id as string, conv.id as string, { ...o, force: true });
          await analyzeLead(db, body.account_id, contact.id as string, conv.id as string, o);
        }
      }
    }
    return NextResponse.json({ ok: true, transcribed: Boolean(transcript), ...result });
  } catch (err) {
    console.error('[hermes/linked] voice failed:', (err as Error).message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
