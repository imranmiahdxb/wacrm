'use client';

// ============================================================
// Market feed: posts from the broker groups being monitored,
// classified (distress sale, listings, buyer/tenant requirements)
// with what each one matches in Imran's book.
// ============================================================

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Flame, Loader2, MessageCircle, Radar } from 'lucide-react';

const KINDS = ['all', 'distress_sale', 'sale_listing', 'rent_listing', 'buyer_requirement', 'tenant_requirement'] as const;
type Kind = (typeof KINDS)[number];

interface Post {
  id: string;
  group_name: string | null;
  sender_name: string | null;
  sender_phone: string | null;
  text: string;
  posted_at: string;
  kind: string | null;
  extracted: { summary?: string; distress_signals?: string[] };
  matches: Array<{ type: string; id: string; label: string }>;
}

export default function MarketPage() {
  const t = useTranslations('Market');
  const supabase = createClient();
  const [kind, setKind] = useState<Kind>('all');
  const [onlyMatches, setOnlyMatches] = useState(false);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    let q = supabase
      .from('group_posts')
      .select('id, group_name, sender_name, sender_phone, text, posted_at, kind, extracted, matches')
      .neq('kind', 'other')
      .not('kind', 'is', null)
      .order('posted_at', { ascending: false })
      .limit(100);
    if (kind !== 'all') q = q.eq('kind', kind);
    if (onlyMatches) q = q.neq('matches', '[]');
    const { data } = await q;
    setPosts((data ?? []) as Post[]);
    setLoading(false);
  }, [supabase, kind, onlyMatches]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div>
        <h1 className="text-xl font-semibold">{t('title')}</h1>
        <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <div className="flex flex-wrap gap-1">
        {KINDS.map((k) => (
          <Button key={k} size="sm" variant={kind === k ? 'default' : 'outline'} onClick={() => setKind(k)}>
            {t(`kind.${k}`)}
          </Button>
        ))}
        <Button size="sm" variant={onlyMatches ? 'default' : 'outline'} onClick={() => setOnlyMatches((v) => !v)}>
          {t('onlyMatches')}
        </Button>
      </div>

      {loading ? (
        <Loader2 className="mx-auto mt-10 h-5 w-5 animate-spin text-muted-foreground" />
      ) : posts.length === 0 ? (
        <div className="rounded-md border p-10 text-center text-muted-foreground">
          <Radar className="mx-auto mb-2 h-6 w-6" />
          {t('empty')}
        </div>
      ) : (
        <ul className="space-y-3">
          {posts.map((p) => (
            <li key={p.id} className="rounded-md border p-4">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                {p.kind === 'distress_sale' && (
                  <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
                    <Flame className="h-3 w-3" /> {t('kind.distress_sale')}
                  </span>
                )}
                {p.kind && p.kind !== 'distress_sale' && <span className="rounded bg-muted px-1.5 py-0.5">{t(`kind.${p.kind as Kind}`)}</span>}
                <span>{p.group_name ?? t('unknownGroup')}</span>
                <span>·</span>
                <span>{new Date(p.posted_at).toLocaleString('en-AE', { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </div>
              <div className="font-medium">{p.extracted?.summary || p.text.slice(0, 140)}</div>
              {p.extracted?.distress_signals?.length ? (
                <div className="text-xs text-red-600">{p.extracted.distress_signals.join(', ')}</div>
              ) : null}
              {p.matches.length > 0 && (
                <div className="mt-2 text-sm">
                  <span className="font-medium">{t('matches')}</span>{' '}
                  {p.matches.map((m) => m.label).join(', ')}
                </div>
              )}
              <details className="mt-2 text-sm text-muted-foreground">
                <summary className="cursor-pointer">{t('original')}</summary>
                <p className="mt-1 whitespace-pre-wrap">{p.text}</p>
              </details>
              {p.sender_phone && (
                <a
                  href={`https://wa.me/${p.sender_phone}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  {t('messageSender', { name: p.sender_name ?? `+${p.sender_phone}` })}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
