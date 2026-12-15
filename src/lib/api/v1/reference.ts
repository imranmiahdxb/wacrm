// The Hermes API reference for Hercules: rendered at GET /api/v1/docs.
export interface Endpoint {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  scope: string;
  summary: string;
  body?: Record<string, unknown>;
  example: unknown;
}

const card = {
  id: '6f1c…', deal_id: '6f1c…', contact_id: 'a2b9…', conversation_id: 'c71e…', column: 'reply_now',
  stage: 'Offer', pipeline: 'Leasing', name: 'Boris', phone: '+971501234567', contact_type: 'tenant',
  unit: 'St Regis 1 Bed, 2304', value: 100000, est_commission: 5000,
  last_msg_text: 'can we do the viewing now?', last_msg_at: '2026-12-13T15:21:00+04:00', last_msg_from: 'them',
  wait_hours: 42.4, next_action: 'Book viewing', next_action_due: '2026-12-15T11:00:00+04:00',
  salesforce_enquiry_id: 'E-734548', amount_received: null, paid_at: null,
};
const summary = {
  cash_this_month: 15000, cash_target: 50000, pipeline_weighted: 41900, pipeline_agreed_weighted: 20800,
  pipeline_offer_weighted: 21100, replies_owed: 35, outreach_done_today: 12, outreach_target: 30,
  month_start: '2026-12-01T00:00:00+04:00', generated_at: '2026-12-15T09:42:55+04:00',
};

export const ENDPOINTS: Endpoint[] = [
  { method: 'GET', path: '/api/v1/board', scope: 'board:read', summary: 'All cards grouped by column (reply_now, viewing, offer, agreed, paid) with the summary strip.',
    example: { data: { column_labels: { reply_now: 'Reply Now', viewing: 'Viewing Booked', offer: 'Offer / Negotiating', agreed: 'Agreed / Contracts', paid: 'Paid' }, columns: { reply_now: [card], viewing: [], offer: [], agreed: [], paid: [] }, summary } } },
  { method: 'GET', path: '/api/v1/reply-now', scope: 'board:read', summary: 'Who is waiting on Imran: their message last and unanswered. Sorted by est_commission, then wait_hours.',
    example: { data: [{ card_id: card.id, deal_id: card.deal_id, contact_id: card.contact_id, conversation_id: card.conversation_id, name: 'Boris', phone: card.phone, contact_type: 'tenant', stage: 'Offer', unit: card.unit, value: 100000, est_commission: 5000, last_msg_from: 'them', last_msg_text: card.last_msg_text, last_msg_at: card.last_msg_at, wait_hours: 42.4, wait_label: 'waiting 1d 18h', next_action: 'Book viewing', salesforce_enquiry_id: 'E-734548' }] } },
  { method: 'GET', path: '/api/v1/summary', scope: 'board:read', summary: 'Cash received this month, weighted pipeline (never added to cash), replies owed, owner outreach done today.',
    example: { data: summary } },
  { method: 'GET', path: '/api/v1/contacts/{phone}', scope: 'contacts:read', summary: 'A contact by phone, matched on the last 9 digits (+971501234567, 00971501234567 and 0501234567 all match). A UUID still works as before.',
    example: { data: { id: 'a2b9…', name: 'Boris', phone: '+971501234567', phone9: '501234567', email: null, contact_type: 'tenant', salesforce_enquiry_id: 'E-734548', temperature: 'hot', wants: '1 bed St Regis', conversation: { id: 'c71e…', last_msg_text: 'can we do the viewing now?', last_msg_at: '2026-12-13T15:21:00+04:00', last_msg_from: 'them' }, deals: [{ id: '6f1c…', title: 'Boris', pipeline: 'Leasing', stage: 'Offer', status: 'open', value: 100000, unit: 'St Regis 1 Bed, 2304', next_action: null, est_commission: 5000, salesforce_enquiry_id: null, amount_received: null, paid_at: null }], created_at: '2026-12-01T10:00:00+04:00', updated_at: '2026-12-13T15:21:00+04:00' } } },
  { method: 'PATCH', path: '/api/v1/deals/{id}', scope: 'deals:write', summary: 'Change any of: stage (viewing / offer / agreed, or a stage name such as "Contract & Ejari" or "Lost"), est_commission (AED override; null = pipeline rule), next_action, salesforce_enquiry_id. Idempotent.',
    body: { stage: 'offer', est_commission: 6000, next_action: 'Chase landlord for cheques', salesforce_enquiry_id: 'E-734548' },
    example: { data: { deal_id: '6f1c…', card: { ...card, column: 'offer', est_commission: 6000, next_action: 'Chase landlord for cheques' } } } },
  { method: 'POST', path: '/api/v1/deals/{id}/paid', scope: 'deals:write', summary: 'Money received. Moves the card to Paid and adds amount_received to cash this month. Date is YYYY-MM-DD (Dubai) or ISO; defaults to now. Idempotent.',
    body: { amount_received: 5000, date: '2026-12-15' },
    example: { data: { deal_id: '6f1c…', card: { ...card, column: 'paid', amount_received: 5000, paid_at: '2026-12-15T12:00:00+04:00' }, cash_this_month: 20000 } } },
  { method: 'GET', path: '/api/v1/outreach/today', scope: 'board:read', summary: "Today's owner outreach batch (built at the 8am sweep, or on first look). Ramp: 10/day week 1, 20 week 2, then 30, mixed 10 St Regis / Burj Crown, 10 expired, 5 renewals, 5 revivals. Status per row: pending / approved / sent / replied / skipped / failed.",
    example: { data: { date: '2026-12-15', target: 10, ramp_note: 'Ramping up: 10 a day now, 20 next week, then 30.', paused: false, counts: { pending: 6, approved: 1, sent: 2, replied: 1, skipped: 0, failed: 0 }, done: 3, pool: { regis_crown: 40, expired: 25, renewal: 9, revival: 12 }, rows: [{ id: '9d2e…', contact_id: 'b81c…', name: 'Ahmed Khan', phone: '+971501234567', category: 'regis_crown', category_label: 'St Regis / Burj Crown', building: 'St. Regis Residences', unit: '2304', note: 'Cold-call sheet row 118', message: "Hi Ahmed, it's Imran, a leasing broker here in Downtown. …", status: 'pending', approved_at: null, sent_at: null, replied_at: null, scheduled_for: null, error: null }] } } },
  { method: 'POST', path: '/api/v1/outreach/{id}/approve', scope: 'messages:send', summary: 'Approve one row: it is queued and goes out from Imran\'s WhatsApp 2–5 minutes after the previous one. Optional body { message } sends an edited text. Refused if it names White & Co. Idempotent: approving twice never sends twice.',
    body: { message: "Hi Ahmed, it's Imran …" },
    example: { data: { id: '9d2e…', status: 'approved', scheduled_for: '2026-12-15T09:14:00+04:00' } } },
  { method: 'POST', path: '/api/v1/outreach/{id}/skip', scope: 'messages:send', summary: 'Drop a row from today. If it was approved but has not gone yet, it is pulled back.',
    example: { data: { id: '9d2e…', status: 'skipped' } } },
  { method: 'POST', path: '/api/v1/outreach/owners', scope: 'contacts:write', summary: 'Add owners to the outreach pool, e.g. from the cold-call sheet. Up to 500 per call. category: regis_crown | expired | renewal | revival. Matched on the last 9 digits, so sending the same owner again updates, never duplicates.',
    body: { owners: [{ phone: '+971501234567', name: 'Ahmed Khan', category: 'regis_crown', building: 'St. Regis Residences', unit: '2304', note: 'Cold-call sheet row 118' }, { phone: '0559876543', category: 'renewal', building: 'Burj Crown', unit: '1805', renewal_date: '2027-02-28' }] },
    example: { data: { added: 2, updated: 0, skipped: [] } } },
  { method: 'GET', path: '/api/v1/changelog', scope: 'none (any valid key)', summary: 'What changed, newest first.',
    example: { data: [{ date: '2026-12-15', version: '2.1.0', changes: ['Money Board is the home page…'] }] } },
];

export const ERRORS_NOTE = 'Errors: { "error": { "code": "bad_request" | "not_found" | "forbidden" | "unauthorized" | "internal", "message": "…" } }. Auth: header Authorization: Bearer <API key>. All timestamps are ISO 8601 with the Asia/Dubai offset (+04:00).';
