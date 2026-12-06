// ============================================================
// Voice notes → text, with Imran's own OpenAI key.
// The reader downloads the voice note (as his WhatsApp does when he
// plays it) and sends the audio here; it's transcribed and filed in the
// chat as "🎤 Voice note: …", so notes, drafts, viewings and follow-ups
// read what was said. The audio itself is never stored.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';

export const MAX_VOICE_BYTES = 2_500_000; // ~20 minutes of WhatsApp voice
export const VOICE_PREFIX = '🎤 Voice note: ';
const MODELS = ['gpt-4o-mini-transcribe', 'whisper-1'];

/** Pure: the chat text for a transcript (or the placeholder when there's none). */
export function voiceText(transcript: string | null, seconds: number | null): string {
  const t = (transcript ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return seconds ? `[voice note, ${Math.round(seconds)}s, couldn't be transcribed]` : '[voice note]';
  return `${VOICE_PREFIX}${t}`.slice(0, 4000);
}

/** Null when there's no OpenAI key or the transcription fails: the caller files a placeholder. */
export async function transcribeVoice(
  db: SupabaseClient,
  accountId: string,
  audio: Buffer,
  mime: string,
): Promise<string | null> {
  const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  if (!config || config.provider !== 'openai' || !config.apiKey) return null;
  const ext = mime.includes('mp4') || mime.includes('m4a') ? 'm4a' : mime.includes('mpeg') ? 'mp3' : 'ogg';
  for (const model of MODELS) {
    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(audio)], { type: mime || 'audio/ogg' }), `voice.${ext}`);
      form.append('model', model);
      form.append('prompt', 'WhatsApp voice note to a Dubai real estate broker about renting, buying or viewing property (Downtown, Burj Khalifa, Business Bay, cheques, AED, Ejari).');
      const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}` },
        body: form,
      });
      if (!res.ok) {
        console.error('[hermes/voice] transcription failed:', model, res.status);
        continue;
      }
      const j = (await res.json()) as { text?: string };
      if (j.text?.trim()) return j.text.trim();
    } catch (err) {
      console.error('[hermes/voice] transcription error:', model, (err as Error).message);
    }
  }
  return null;
}
