// What changed in Hermes, newest first. Served at GET /api/v1/changelog and mirrored in CHANGELOG.md.
export interface ChangeEntry { date: string; version: string; changes: string[] }

export const CHANGELOG: ChangeEntry[] = [
  {
    date: '2026-12-15',
    version: '2.2.0',
    changes: [
      'Contacts carry phone9 (last 9 digits, indexed); contact lookup by phone uses it.',
      'Morning sweep closes Hermes jobs with no deal and no activity for 14 days (never promises or future jobs) and keeps one open job of each kind per person.',
    ],
  },
  {
    date: '2026-12-15',
    version: '2.1.0',
    changes: [
      'Money Board is the home page (/board): Reply Now → Viewing Booked → Offer / Negotiating → Agreed / Contracts → Paid.',
      'Reply Now is worked out from WhatsApp: their message last, unanswered, not just "thanks", last 30 days, business chats only.',
      'Cash received this month (vs AED 50,000) and weighted pipeline (Agreed 80% + Offer 40%) are kept apart.',
      'New endpoints: GET /api/v1/board, /reply-now, /summary, /changelog, /docs; PATCH /api/v1/deals/{id}; POST /api/v1/deals/{id}/paid.',
      'GET /api/v1/contacts/{phone} looks a contact up by the last 9 digits of any phone format, with salesforce_enquiry_id and deals.',
      'New API key scopes: board:read, deals:write.',
      'Every /api/v1 timestamp now carries the Asia/Dubai offset (+04:00). Same instant, different notation.',
      'Server code moved to Mumbai (bom1), next to the database: the board loads in under a second.',
    ],
  },
];
