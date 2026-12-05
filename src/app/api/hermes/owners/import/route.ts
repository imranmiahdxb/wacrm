// ============================================================
// POST /api/hermes/owners/import?source=<file name>
// Body: the CSV text (Excel → File → Save As → CSV).
// Signed-in agents and above. Uses the caller's RLS-scoped client.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { parseOwnerCsv } from '@/lib/hermes/owners-import';
import { storeOwners } from '@/lib/hermes/owners-store';

const MAX_BYTES = 10_000_000;

export async function POST(request: Request) {
  try {
    const ctx = await requireRole('agent');
    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > MAX_BYTES) return NextResponse.json({ error: 'File is too large (10 MB max).' }, { status: 413 });
    const text = await request.text();
    if (text.length > MAX_BYTES) return NextResponse.json({ error: 'File is too large (10 MB max).' }, { status: 413 });

    const source = (new URL(request.url).searchParams.get('source') ?? 'Owner import').slice(0, 200);
    let parsed;
    try {
      parsed = parseOwnerCsv(text);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
    if (parsed.rows.length === 0) {
      return NextResponse.json({ error: 'No rows with a building, unit and phone number were found.', skipped: parsed.skipped.slice(0, 50) }, { status: 400 });
    }

    const { data: tz } = await ctx.supabase.from('assistant_settings').select('timezone').eq('account_id', ctx.accountId).maybeSingle();
    const stored = await storeOwners(ctx.supabase, ctx.accountId, parsed.rows, source, tz?.timezone ?? 'Asia/Dubai');
    return NextResponse.json({
      data: { rows: parsed.rows.length, skipped: parsed.skipped.length, skipped_sample: parsed.skipped.slice(0, 20), ...stored },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
