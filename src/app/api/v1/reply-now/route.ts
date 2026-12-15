// GET /api/v1/reply-now — who is waiting on Imran, most commission first, then longest wait. (scope: board:read)
import { requireApiKey } from '@/lib/auth/api-context';
import { ok, toApiErrorResponse } from '@/lib/api/v1/respond';
import { loadBoard, waitLabel } from '@/lib/hermes/board';

export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'board:read');
    const board = await loadBoard(ctx.supabase, ctx.accountId);
    return ok(board.columns.reply_now.map((c) => ({
      card_id: c.id, deal_id: c.deal_id, contact_id: c.contact_id, conversation_id: c.conversation_id,
      name: c.name, phone: c.phone, contact_type: c.contact_type, stage: c.stage, unit: c.unit, value: c.value,
      est_commission: c.est_commission, last_msg_from: c.last_msg_from, last_msg_text: c.last_msg_text, last_msg_at: c.last_msg_at,
      wait_hours: c.wait_hours, wait_label: waitLabel(c.wait_hours), next_action: c.next_action, salesforce_enquiry_id: c.salesforce_enquiry_id,
    })));
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
