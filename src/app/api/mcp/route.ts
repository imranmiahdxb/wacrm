// ============================================================
// POST /api/mcp — Hermes as an MCP server for outside AIs (Grok…).
// Authorization: Bearer <key>, or ?key=<key> in the address.
// ============================================================

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { handleRpc, hashKey } from '@/lib/hermes/mcp';

export const maxDuration = 30;

async function accountFor(request: Request): Promise<string | null> {
  // A Bearer header, or ?key= in the address for AIs (like Grok) that only take a URL.
  const key = ((request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim()) || (new URL(request.url).searchParams.get('key') ?? '').trim();
  if (!key.startsWith('hk_') || key.length < 20) return null;
  const db = supabaseAdmin();
  const { data } = await db.from('ai_keys').select('id, account_id').eq('key_hash', hashKey(key)).is('revoked_at', null).maybeSingle();
  if (!data) return null;
  await db.from('ai_keys').update({ last_used_at: new Date().toISOString() }).eq('id', data.id);
  return data.account_id as string;
}

export async function POST(request: Request) {
  const accountId = await accountFor(request);
  if (!accountId) return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or wrong Hermes key' } }, { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Bad JSON' } }, { status: 400 });
  }
  const db = supabaseAdmin();
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.slice(0, 20).map((m) => handleRpc(db, accountId, m)))).filter(Boolean);
    return out.length ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
  }
  const out = await handleRpc(db, accountId, body as never);
  return out ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
}

// Stateless server: no event stream, no sessions to end.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
