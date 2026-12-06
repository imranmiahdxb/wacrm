# Hermes WhatsApp reader (read-only)

Links to your WhatsApp like WhatsApp Desktop and forwards to the CRM:

- **Chats** (`READ_CHATS=on`, the default): messages clients send you, what you send from your phone, and your "Message yourself" notes. Hermes drafts replies for pipeline clients onto the Send list.
- **Broker groups** you choose (`GROUP_IDS`): into the Market feed.

## It only reads

- Every sending method is disabled when it starts, so this process cannot send a message, mark a chat read, show you online or typing, or change a chat.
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
PAIR_PHONE=971585370247
```

First link: `npm start`. It prints an 8-character code. On your phone: WhatsApp → Settings → Linked devices → Link a device → "Link with phone number instead", and type the code.

Pick groups (optional): `npm run list-groups`, copy the ids you want into `GROUP_IDS`, restart.

Keep it running: `npx pm2 start npm --name hermes-reader -- start && npx pm2 save`.

Tests: `npm test`.
