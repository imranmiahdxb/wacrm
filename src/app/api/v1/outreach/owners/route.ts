// POST /api/v1/outreach/owners — add owners to the outreach pool (e.g. from the cold-call sheet). (scope: contacts:write)
// Body: { owners: [{ phone, name?, category: regis_crown|expired|renewal|revival, building?, unit?, note?, renewal_date? (YYYY-MM-DD) }] }
// Up to 500 per call. Matched on the last 9 digits: sending the same owner again updates them, never duplicates.
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { addLeads, OutreachError, type LeadInput } from '@/lib/hermes/outreach';

export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'contacts:write');
    const b = (await request.json().catch(() => null)) as { owners?: LeadInput[] } | null;
    if (!Array.isArray(b?.owners) || !b.owners.length) return fail('bad_request', 'owners must be a non-empty array', 400);
    if (b.owners.length > 500) return fail('bad_request', 'At most 500 owners per call', 400);
    try {
      return ok(await addLeads(ctx.supabase, ctx.accountId, b.owners, 'api'));
    } catch (e) {
      if (e instanceof OutreachError) return fail('bad_request', e.message, e.status);
      throw e;
    }
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
