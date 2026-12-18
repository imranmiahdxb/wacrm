// What changed in Hermes, newest first. Served at GET /api/v1/changelog and mirrored in CHANGELOG.md.
export interface ChangeEntry { date: string; version: string; changes: string[] }

export const CHANGELOG: ChangeEntry[] = [
  {
    date: '2026-12-17',
    version: '2.4.0',
    changes: [
      'Hermes can now send the first message to a new number (outreach) through send_message (Grok) and POST /api/v1/messages, spaced 2–5 minutes apart (the hourly and daily caps on first messages were removed 17–18 Dec). New numbers are saved as contacts automatically.',
      'No daily cap on Grok/API sends any more; the hourly cap is 40 (was 20 an hour and 60 a day).',
      'Responses say first_contact, contact_created and when it goes out (send_after / goes_out_at).',
    ],
  },
  {
    date: '2026-12-15',
    version: '2.3.0',
    changes: [
      'Owner outreach (/outreach): a daily batch of drafted first messages, 10 St Regis / Burj Crown, 10 expired, 5 renewals, 5 revivals, ramping 10 → 20 → 30 a day.',
      'Each row: Approve, Edit, Skip. Approved messages go out 2–5 minutes apart from his WhatsApp; two failures in a day pause outreach.',
      'Replies are tracked automatically and land in Reply Now. Nobody is messaged twice within 30 days; owners with a live deal are left out.',
      'New endpoints: GET /api/v1/outreach/today, POST /api/v1/outreach/{id}/approve, POST /api/v1/outreach/{id}/skip, POST /api/v1/outreach/owners.',
      'Tenant and landlord deals are no longer linked into one deal automatically.',
    ],
  },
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
