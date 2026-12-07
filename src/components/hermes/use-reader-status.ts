'use client';

// ============================================================
// Is the WhatsApp reader on the Mac linked and checking in?
// It checks in every 30 seconds; silent for 5 minutes = offline.
// Used so screens built for Meta's connection don't say "not
// connected" when the number is linked through the reader.
// ============================================================

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';

export interface ReaderStatus {
  /** null while loading */
  online: boolean | null;
  phone: string | null;
  seenAt: string | null;
  /** The number is linked through the reader (not Meta's API): Meta-only screens are hidden. */
  linked: boolean;
}

export const READER_ONLINE_MS = 5 * 60_000;

export function useReaderStatus(): ReaderStatus {
  const [status, setStatus] = useState<ReaderStatus>({ online: null, phone: null, seenAt: null, linked: false });
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    const load = async () => {
      const { data } = await supabase.from('assistant_settings').select('reader_seen_at, operator_phone').limit(1).maybeSingle();
      if (cancelled) return;
      const seenAt = (data?.reader_seen_at as string | null) ?? null;
      setStatus({
        online: Boolean(seenAt && Date.now() - Date.parse(seenAt) < READER_ONLINE_MS),
        phone: (data?.operator_phone as string | null) ?? null,
        seenAt,
        linked: Boolean(data?.operator_phone || seenAt),
      });
    };
    const first = setTimeout(() => void load(), 0);
    const every = setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(every);
    };
  }, []);
  return status;
}
