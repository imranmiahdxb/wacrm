// GET /api/v1/changelog — what changed, newest first. (any valid key)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { CHANGELOG } from '@/lib/api/v1/changelog';

export async function GET(request: Request) {
  try {
    await requireApiKey(request);
    return ok(CHANGELOG);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
