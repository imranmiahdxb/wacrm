// ============================================================
// GET /api/hermes/media/<account>/linked/<file> — shows a privately
// stored client document to a logged-in member of that account: checks
// the account, then redirects to a 60-second signed link.
// ============================================================

import { NextResponse } from 'next/server';
import { requireRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/ai/admin-client';
import { MEDIA_BUCKET } from '@/lib/hermes/linked-media';

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  try {
    const { accountId } = await requireRole('viewer');
    const { path } = await params;
    const key = path.map(decodeURIComponent).join('/');
    if (!key.startsWith(`${accountId}/linked/`) || key.includes('..')) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    const download = new URL(request.url).searchParams.get('download');
    const { data, error } = await supabaseAdmin().storage.from(MEDIA_BUCKET)
      .createSignedUrl(key, 60, download ? { download: key.split('/').pop() } : undefined);
    if (error || !data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const res = NextResponse.redirect(data.signedUrl, 302);
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
  } catch (err) {
    return toErrorResponse(err);
  }
}
