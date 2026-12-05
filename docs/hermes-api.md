# Hermes API (additions to `/api/v1`)

All endpoints use the same API keys, envelope and rate limits as the rest of the public API (`docs/public-api.md`). Apply migrations `100_hermes_core.sql` and `101_hermes_redeem_invitation.sql` first.

New scopes: `tasks:read`, `tasks:write`, `calls:write`.

| Method | Path | Scope | What it does |
|---|---|---|---|
| GET | `/api/v1/next-action` | tasks:read | The ONE next task (due first, then priority, then time), its contact brief, and how many tasks are due |
| GET | `/api/v1/tasks?status=open&contact_id=&due_before=` | tasks:read | List tasks (keyset-paginated) |
| POST | `/api/v1/tasks` | tasks:write | Create a task: `type`, `title`, `due_at`, optional `contact_id`, `unit_id`, `deal_id`, `priority` (1–3), `playbook` |
| PATCH | `/api/v1/tasks/{id}` | tasks:write | `{"status":"done"}`, `{"status":"cancelled"}`, or snooze `{"status":"snoozed","due_at":"…"}` |
| GET | `/api/v1/contacts/{id}/brief` | tasks:read | Pre-call brief: who, units, last call key points, promises, goal |
| POST | `/api/v1/calls` | calls:write | Log a call's key points and book the follow-up from a callback intent |

## Logging a call

```json
POST /api/v1/calls
{
  "contact_id": "…",
  "consent": "announced",
  "summary": "Owner happy to re-let once tenant leaves.",
  "key_points": {
    "timeline": "tenant leaves 1 March",
    "budget_or_price": "wants 165k in 2 cheques",
    "promises_made": "send Burj Crown comparables",
    "next_step": "Call about re-letting"
  },
  "callback": { "kind": "tenant_leaving", "leaveDate": "2027-03-01" },
  "complete_task_id": "…"
}
```

Callback kinds: `tenant_leaving {leaveDate}`, `renewed {tenancyEndDate?}`, `selling_later {saleDate}`, `call_on {date, time?}`, `tenancy_end {tenancyEndDate}`, `no_clear_answer {temperature}`. Dates are `YYYY-MM-DD` in the account's timezone (default Asia/Dubai); callbacks skip Saturday and Sunday unless the client named the date. Rules can be overridden per account in `assistant_settings.callback_rules`.

Only key points are stored. Never send audio or full transcripts.
