// ============================================================
// Saving learned style pairs from a WhatsApp export.
// Re-importing the same chat replaces its pairs (no duplicates).
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { buildStylePairs, exportTextFromFile, parseWhatsAppExport } from './style';
import { logActivity } from './tasks';

export const MAX_EXPORT_BYTES = 25_000_000;

export interface ImportResult {
  source: string;
  messages: number;
  pairs: number;
  total: number;
}

export async function importStyleExport(
  db: SupabaseClient,
  accountId: string,
  source: string,
  bytes: Uint8Array,
  operatorNames: string[],
): Promise<ImportResult> {
  if (bytes.length > MAX_EXPORT_BYTES) throw new Error('Export is too large (25 MB max)');
  const messages = parseWhatsAppExport(exportTextFromFile(bytes));
  const pairs = buildStylePairs(messages, operatorNames);
  const cleanSource = source.replace(/\.(zip|txt)$/i, '').slice(0, 200) || 'WhatsApp export';

  await db.from('style_examples').delete().eq('account_id', accountId).eq('source', cleanSource);
  for (let i = 0; i < pairs.length; i += 500) {
    const rows = pairs.slice(i, i + 500).map((p) => ({
      account_id: accountId,
      source: cleanSource,
      context: p.context,
      reply: p.reply,
      is_opener: p.isOpener,
      sent_at: p.sentAt,
    }));
    const { error } = await db.from('style_examples').insert(rows);
    if (error) throw error;
  }
  const { count } = await db.from('style_examples').select('id', { count: 'exact', head: true }).eq('account_id', accountId);
  await logActivity(db, accountId, {
    actor: 'assistant', action: 'style.imported', payload: { source: cleanSource, messages: messages.length, pairs: pairs.length }, result: 'ok',
  });
  return { source: cleanSource, messages: messages.length, pairs: pairs.length, total: count ?? pairs.length };
}
