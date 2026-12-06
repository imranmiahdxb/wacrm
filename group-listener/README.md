# Hermes WhatsApp reader

Links to your WhatsApp like WhatsApp Desktop and forwards to the CRM:

- **Chats** (`READ_CHATS=on`, the default): messages clients send you, what you send from your phone, and your "Message yourself" notes. Hermes drafts replies for pipeline clients onto the Send list.
- **Broker groups** you choose (`GROUP_IDS`): into the Market feed.

## It reads; it sends only what you send, or what you switch on

- **Messages you type in the CRM inbox** go out from your number within about 10 seconds, as you. Text only for now.

- **Switch off (default): it sends nothing.** Every sending method is disabled when it starts.
- **Switch on** (Send list page → "Cover mode can reply for me"): during cover mode only, it replies to tagged clients (owners, tenants, buyers, investors) who wrote in the last 24 hours. Never cold messages, never friends or untagged numbers.
  - Timed like you: learned from how long you usually take to reply (2–8 minutes until it has learned), plus typing time. Outside your reply hours it waits until the morning.
  - Like a person: it opens the chat (blue ticks), pauses, shows typing for about as long as the message takes, then sends.
  - Limits: 8 an hour and 40 a day by default, plus a brake of 10 an hour on the Mac itself. `SEND_REPLIES=off` in `.env` blocks replies on this Mac whatever the CRM says.
  - If you answer from your phone first, its reply is cancelled. If cover mode ends or the switch goes off, waiting replies are dropped.
- It lets WhatsApp do its normal sync when linking, like any desktop app, but forwards nothing from it: only new messages from the last 15 minutes. It never downloads media or looks up profiles.
- It appears as one device ("WhatsApp on Mac") and stays the same device. If you log it out from your phone, or another session replaces it, it **stops** rather than re-linking.
- After a network drop it reconnects slowly, backing off up to 10 minutes.
- `IGNORE_PHONES` keeps chosen numbers (family, friends) out of the CRM entirely.

An unofficial client still carries some risk to the number. This one is built to keep that as low as possible, but it can't be zero.

## Set up (on the Mac that stays on)

```bash
cd group-listener
npm install
npm run build
cp .env.example .env   # then fill it in
```

`.env`:

```
CRM_URL=https://hermes-crm-seven.vercel.app
ACCOUNT_ID=<your CRM account id>
HERMES_GROUPS_SECRET=<same 32+ character value as in Vercel>
READ_CHATS=on
GROUP_IDS=
IGNORE_PHONES=
LINK_WITH=qr
```

First link: the setup script opens a page with a QR code. On your phone: WhatsApp → Settings → Linked devices → Link a device, and scan it. (Or `LINK_WITH=code` with `PAIR_PHONE` for an 8-character code.)

Pick groups (optional): `npm run list-groups`, copy the ids you want into `GROUP_IDS`, restart.

Keep it running: the setup script starts it with pm2 (`npx pm2 logs hermes-reader` to watch).

Tests: `npm test`.
