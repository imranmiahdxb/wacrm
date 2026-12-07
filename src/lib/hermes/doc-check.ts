// ============================================================
// Does a WhatsApp photo show a document (title deed, Emirates ID…)?
// One small vision call with his OpenAI key ("low" detail, a fraction
// of a cent). No key, or any failure: treated as an ordinary photo
// and not kept.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAiConfig } from '@/lib/ai/config';
import { DOC_CHECK_PROMPT, parseDocKind, type DocKind } from './linked-media';

export async function checkPhotoForDocument(db: SupabaseClient, accountId: string, image: Buffer, mime: string): Promise<DocKind> {
  const config = await loadAiConfig(db, accountId, { requireActive: false }).catch(() => null);
  if (!config || config.provider !== 'openai' || !config.apiKey) return 'photo';
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        max_completion_tokens: 400,
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: DOC_CHECK_PROMPT },
            { type: 'image_url', image_url: { url: `data:${mime};base64,${image.toString('base64')}`, detail: 'low' } },
          ],
        }],
      }),
    });
    if (!res.ok) {
      console.error('[hermes/doc-check] failed:', res.status);
      return 'photo';
    }
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return parseDocKind(j.choices?.[0]?.message?.content ?? '');
  } catch (err) {
    console.error('[hermes/doc-check] error:', (err as Error).message);
    return 'photo';
  }
}
