'use client';

// Settings: let an outside AI (Grok, Claude…) use Hermes over MCP.
// Make a key, copy the address and key into the AI's connector settings.
// The key is shown once; Stop turns it off at once.

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, KeyRound } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

type Key = { id: string; label: string; key_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null };

export function AiAccessPanel() {
  const supabase = createClient();
  const [keys, setKeys] = useState<Key[]>([]);
  const [label, setLabel] = useState('Grok');
  const [fresh, setFresh] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const url = typeof window === 'undefined' ? '/api/mcp' : `${window.location.origin}/api/mcp`;

  const load = useCallback(async () => {
    const { data } = await supabase.from('ai_keys').select('id, label, key_prefix, created_at, last_used_at, revoked_at').is('revoked_at', null).order('created_at', { ascending: false });
    setKeys((data ?? []) as Key[]);
  }, [supabase]);
  useEffect(() => {
    const id = setTimeout(() => void load(), 0);
    return () => clearTimeout(id);
  }, [load]);

  async function make() {
    setBusy(true);
    const res = await fetch('/api/hermes/ai-keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) }).catch(() => null);
    setBusy(false);
    const j = res?.ok ? ((await res.json()) as { key: string }) : null;
    if (!j) return toast.error('Could not make a key');
    setFresh(j.key);
    await load();
  }
  async function stop(id: string) {
    const res = await fetch(`/api/hermes/ai-keys?id=${id}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) return toast.error('Could not stop it');
    toast.success('That AI can no longer use Hermes');
    await load();
  }
  const copy = (s: string) => void navigator.clipboard.writeText(s).then(() => toast.success('Copied'));

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center gap-2">
        <KeyRound className="h-4 w-4" />
        <h3 className="font-semibold">Connect an AI (Grok, Claude…)</h3>
      </div>
      <p className="text-sm text-muted-foreground">
        The AI can look up your jobs, promises, chats, deals and listings, send WhatsApp messages as you, including first messages to new numbers (through your phone, at a human pace, up to 40 an hour, new numbers spaced 2–5 minutes apart, never naming White &amp; Co), and tick off jobs.
        In the AI&apos;s connector or MCP settings, add a remote MCP server with the address below and the key as a Bearer token.
      </p>
      <div className="flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">Address</span>
        <code className="rounded bg-muted px-2 py-1">{url}</code>
        <Button size="sm" variant="ghost" onClick={() => copy(url)} aria-label="Copy address"><Copy className="h-3.5 w-3.5" /></Button>
      </div>
      {fresh && (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/30">
          <div className="font-medium">Your new key. Copy it now: it won&apos;t be shown again.</div>
          <div className="text-xs">For Grok: copy this whole address (the key is inside it) and tell Grok &ldquo;Add this MCP server&rdquo;, or paste it into grok.com/connectors → New Connector → Custom.</div>
          <div className="flex items-center gap-2">
            <code className="break-all rounded bg-background px-2 py-1 text-xs">{`${url}?key=${fresh}`}</code>
            <Button size="sm" onClick={() => copy(`${url}?key=${fresh}`)}><Copy className="mr-1 h-3.5 w-3.5" /> Copy address for Grok</Button>
          </div>
          <div className="text-xs text-muted-foreground">Or, for apps that take a key separately, the key on its own:</div>
          <div className="flex items-center gap-2">
            <code className="break-all rounded bg-background px-2 py-1">{fresh}</code>
            <Button size="sm" onClick={() => copy(fresh)}><Copy className="mr-1 h-3.5 w-3.5" /> Copy key</Button>
          </div>
          <div className="text-xs text-muted-foreground">Paste it into Grok yourself. Anyone with this key can message your clients as you, so don&apos;t share it.</div>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Input className="h-8 max-w-40" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Name for this key" />
        <Button size="sm" disabled={busy} onClick={() => void make()}>Make a key</Button>
      </div>
      {keys.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 px-3 py-2">
              <span className="font-medium">{k.label}</span>
              <code className="text-xs text-muted-foreground">{k.key_prefix}…</code>
              <span className="text-xs text-muted-foreground">{k.last_used_at ? `last used ${new Date(k.last_used_at).toLocaleString()}` : 'not used yet'}</span>
              <Button size="sm" variant="outline" className="ml-auto h-7" onClick={() => void stop(k.id)}>Stop</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
