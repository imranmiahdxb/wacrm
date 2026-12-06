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

## Remote connector for the Claude app

`mcp-server/` now has an HTTP entry point (`npm run build && npm run start:http`) so the CRM can be added to the Claude app as a custom connector by URL.

Environment:

| Variable | Value |
|---|---|
| `WACRM_BASE_URL` | Your CRM URL, e.g. `https://crm.example.com` |
| `WACRM_API_KEY` | An API key from Settings → API keys with `contacts:read`, `conversations:read`, `messages:read`, `tasks:read`, `tasks:write`, `calls:write` |
| `WACRM_ENABLE_WRITES` | `true` to allow log_call_notes / create_task / update_task (and the existing write tools) |
| `MCP_URL_SECRET` | A random string of at least 32 characters (`openssl rand -hex 24`) |
| `PORT` | Default `8787` |

Connector URL: `https://<host>/mcp/<MCP_URL_SECRET>`. Treat it like a password: anyone with the URL can use the tools. Rotate the secret if it leaks. Health check: `GET /health`.

Hermes tools: `get_next_action`, `get_contact_brief`, `list_tasks` (always on); `log_call_notes`, `create_task`, `update_task` (writes).

## WhatsApp assistant (operator channel)

Imran messages the business number from his own phone and the assistant replies with one action at a time.

| Imran types | Assistant does |
|---|---|
| `next` | Shows the next due task with a short brief and the number to call, and makes it the task in focus |
| `done` or `done - <notes>` | Completes the task in focus; with notes, extracts key points and books the callback, then shows the next one |
| `notes: <notes>` | Saves notes on the contact in focus (key points only) and books the callback |
| `snooze 2h` / `snooze 3d` / `snooze tomorrow` / `skip` | Moves the task in focus, then shows the next one |
| `how many` | Due now / open in total |
| `cover me` / `cover me till 4pm` / `back` | Cover mode on/off; `back` sends the hand-back summary |
| `cover notes: …` | Facts cover mode may use (free slots, prices you're happy to share) |
| `send` / `send: <your words>` | Sends the drafted follow-up on the task in focus |
| `style` | How many of your past replies the assistant has learned from |
| *(a WhatsApp chat export, sent as a file)* | Learns how you write from it |
| anything else | Saved as a to-do for today, never dropped |

Setup:
1. Apply migration `102_hermes_assistant_state.sql`.
2. Insert the operator: `insert into assistant_settings (account_id, operator_phone) values ('<account id>', '+9715XXXXXXXX');`
3. Configure the AI provider in Settings → AI (used to extract key points from notes; without it, notes are saved as plain text).
4. Register the webhook: `POST /api/v1/webhooks` with `{"url":"https://<your-crm>/api/hermes/webhook","events":["message.received"]}` and put the returned secret in the env var `HERMES_WEBHOOK_SECRET`.

Voice notes from the operator aren't transcribed yet; the assistant asks for text (keyboard dictation works).

## Cover mode

While cover mode is on, every text from a client on the business number is answered **as Imran**: first person, his tone, using his own past replies as examples (`style_examples`, migration `103_hermes_style.sql`). On each message it also judges urgency (hot / warm / nurture / cold), picks up timelines (move-in, tenancy end, "after handover", "call me Tuesday"), updates the contact's temperature and keeps one dated follow-up task per contact. Hot leads trigger an alert to Imran.

It hands back (with a natural holding reply in Imran's voice) anything about price, rent, commission, exclusivity or offers, complaints, legal or payment issues, anything urgent or personal, and anything it isn't sure about; each becomes a priority-1 task. If someone asks outright whether they're talking to a person or a bot, it answers honestly and hands back. Replies per conversation are capped (`cover_max_replies`, default 6). Contacts marked `do_not_contact` or `contact_type = 'other'` are never answered.

When cover ends ("back", or the end time passes), Imran gets one summary: chats that need him first, then the ones handled, each with temperature, timeline and follow-up date.

**Turn off wacrm's own AI auto-reply** (Settings → AI) when using cover mode, or clients get two answers.

## Learning Imran's style

Imran exports a chat on his phone (open chat → name → Export chat → Without media) and shares it to the business number. iPhone `.zip` and Android `.txt` exports both work. Each of his turns is paired with what the other person said before it; phone numbers, emails, Emirates IDs and link paths are removed before storing. Re-sending the same chat replaces it. His name in the export must contain `assistant_settings.operator_name` (default "Imran").

## Follow-up engine

`GET /api/hermes/cron` with header `x-cron-secret: <HERMES_CRON_SECRET>` (16+ characters), once a day around 08:30 Dubai. For every conversation where Imran spoke last and the client has been silent longer than their temperature allows (hot 2 days, warm 7, nurture 30), and who has no open task, it creates a chase task with a follow-up drafted in Imran's style (max 30 a day). Imran gets a morning nudge and works through them with `next` → `send` / `send: …` / `skip`.

WhatsApp only allows free text within 24 hours of the client's last message. Outside that window `send` uses the approved template named in `assistant_settings.followup_template_name` with `{{1}}` = first name and `{{2}}` = the follow-up line (for example "Hi {{1}}, {{2}}" with some fixed wording around it, as Meta requires). Without a template, Imran is told to send it himself.

## Environment variables

| Variable | Used by |
|---|---|
| `HERMES_WEBHOOK_SECRET` | `/api/hermes/webhook` (signing secret of the self-registered webhook) |
| `HERMES_CRON_SECRET` | `/api/hermes/cron` |


## Owners

**Owners** (sidebar) lists every unit with its owner(s), all their numbers (call and WhatsApp links), tenancy end with days left, status and rent. Search by building, unit, owner or number; filter tenancies ending in 30/60/90/120 days.

Import an owner spreadsheet saved as CSV (`POST /api/hermes/owners/import?source=<file name>`, signed-in agents). Needs Building/Project and Unit columns plus at least one phone column; owner name, extra phones, email, beds, size, expiry, rent, status and notes are read when present. Dubai number formats are normalised (050…, 5…, 00971…, +971…), several numbers per owner are kept (`contacts.alt_phones`), contacts are de-duplicated by phone and units by building + unit. Every tenancy ending in the next 150 days gets an owner call task.

## Market feed (broker WhatsApp groups)

`group-listener/` is a separate read-only service that links to Imran's WhatsApp and forwards posts from chosen groups to `POST /api/hermes/groups/ingest` (signed with `HERMES_GROUPS_SECRET`). See `group-listener/README.md`. **It uses an unofficial WhatsApp client, against WhatsApp's terms; the account owner accepted the risk to the linked number.**

Each post is classified by the account's AI model (distress sale, sale or rent listing, buyer or tenant requirement), with building, community, beds, price/rent, cheques, move-by date and the distress wording it used. Then:

- Listings and distress sales are matched against Imran's active client requirements (budget +5%).
- Buyer and tenant requirements are matched against his units: vacant, listed, tenancy ending near the move date, or an owner flagged as wanting to sell. They are also kept as requirements so later listings can be matched to them (co-broke).
- Distress deals and any matches trigger a WhatsApp alert to Imran; everything is listed on the **Market** page.

Imran adds what a client wants from WhatsApp with `req: 2BR Burj Crown up to 1.85M` while that client is in focus.

Cost control: at most `assistant_settings.groups_daily_ai_cap` posts (default 300) are read by the AI per 24 hours; chit-chat is skipped before any AI call; anything over the cap is stored but not read.

"Distress" means the post itself says so (urgent, below OP, price drop, a stated discount). Prices are not yet checked against DXB Interact comparables.

## Read-only mode (default)

Nothing is sent to WhatsApp unless the deployment sets `WHATSAPP_SENDING=on`. Every Meta send, reaction, typing indicator and read receipt in `src/lib/whatsapp/meta-api.ts` checks `assertSendingAllowed()` first, so no path (inbox, automations, flows, AI replies, broadcasts, Hermes) can send while it is off.

In read-only mode:
- **Drafts, not replies.** Every text from a contact tagged owner, tenant, buyer or investor gets a reply drafted in Imran's style (`tasks` type `whatsapp`, source `assistant`, `draft_message`). One open draft per person; a newer message replaces it. Turn off with `assistant_settings.draft_replies = false`.
- **Send list** (`/send`): replies, follow-ups, and prospects. Prospecting only lists owners whose tenancy ended in the last year or ends within 150 days, plus referrals (`contacts.referred_by` or a `data_source` containing "referral"). "Open in WhatsApp" opens `wa.me` with the message filled in; Imran sends it himself. "Sent" closes it and books a 3-day chase.
- **Notes for Imran** (command answers, alerts, the morning digest) go to `activity_log` as `operator.note` instead of WhatsApp.

## Read-only WhatsApp reader

`group-listener/` reads Imran's main number as a linked device and forwards one-to-one chats to `POST /api/hermes/linked/ingest` and chosen groups to `/api/hermes/groups/ingest`, both signed with `HERMES_GROUPS_SECRET`. It cannot send (all sending methods are disabled at start-up), never marks read or shows presence, forwards only messages from the last 15 minutes, and stops rather than re-linking if logged out or replaced. Setup on a Mac: `group-listener/setup-mac.sh`.

The CRM runs reader messages through the same inbound pipeline as Meta's webhook (`src/lib/whatsapp/inbound-processor.ts`), then calls Hermes directly (`handleHermesInbound`), so no wacrm webhook registration is needed in this mode. Messages he sends from his phone are saved to the thread and close that person's open reply draft. His "Message yourself" chat is the operator channel; his number is saved as `operator_phone` on first contact.

## Cover mode sending switch

Off by default (`assistant_settings.cover_send_enabled`). Controlled from the Send list page, which also starts and stops cover mode and shows replies waiting to go out.

When on, a cover-mode reply to a contact tagged owner, tenant, buyer or investor is queued in `reply_outbox` instead of only drafted (the draft stays on the Send list too, so nothing is missed). It goes out through the reader on the Mac:

- **Timing like Imran's:** one of his real reply delays from the last 30 days, with jitter, once there are 5 or more; 2–8 minutes before that. Plus typing time (about 3.5 characters a second). Clamped to 40 seconds–30 minutes, and moved to 5–40 minutes after the start of his reply hours (`reply_hours_start`/`reply_hours_end`, default 08:30–22:30) if it would land outside them.
- **Checked again at send time** (`POST /api/hermes/linked/outbox`, action `claim`): switch on, cover on, inside hours, under `max_replies_hour` (8) and `max_replies_day` (40), contact not do-not-contact, they wrote in the last 24 hours, and nobody has answered since. Switch off or cover over: waiting replies are cancelled. One reply per claim.
- **On the Mac:** marks their message read, pauses, shows typing for about as long as the text takes, sends, goes back offline. A local brake of 10 an hour, and `SEND_REPLIES=off` in the reader's `.env` blocks replies whatever the CRM says.
- **He answers first:** any waiting reply to that person is cancelled (from the reader's own-message sync, or "Sent" on the Send list).
- **Results:** sent replies join the thread and close the draft; failures become a priority-1 task with the text.
