# Hermes group listener (read-only)

Reads new posts in the WhatsApp broker groups you choose and forwards them to the CRM, which classifies each post (distress sale, listing, buyer or tenant requirement), matches it against your units, owners and clients, and alerts you on WhatsApp.

It links to your WhatsApp as a linked device, like WhatsApp Web. It never sends messages, never marks chats as read, never shows you online, and ignores every chat that isn't a chosen group. **It uses an unofficial WhatsApp client, which is against WhatsApp's terms and puts the linked number at some risk.**

## Setup

1. In the CRM's environment set `HERMES_GROUPS_SECRET` to a random string of 32+ characters (`openssl rand -hex 24`), and apply migration `104_hermes_market_feed.sql`.
2. On the server that will run the listener (Node 20+):
   ```bash
   cd group-listener && npm install && npm run build
   PAIR_PHONE=9715XXXXXXXX node dist/index.js --list-groups
   ```
   Enter the pairing code on your phone: WhatsApp → Linked devices → Link a device → Link with phone number. (Leave `PAIR_PHONE` unset to scan a QR instead.) It prints every group with its id.
3. Pick the groups to read. Save them in the CRM:
   ```sql
   update assistant_settings set monitored_groups = '[{"id":"1203...@g.us","name":"NEW STOCK CHAT - DOWNTOWN"}]' where account_id = '<account id>';
   ```
   and start the listener with the same ids:
   ```bash
   CRM_URL=https://your-crm.example.com ACCOUNT_ID=<account id> HERMES_GROUPS_SECRET=<secret> \
   GROUP_IDS=1203...@g.us,1203...@g.us npm start
   ```
   Run it under pm2 or Docker so it restarts. The `auth/` folder holds the link to your WhatsApp: keep it private and never commit it.
4. To stop reading, unlink the device in WhatsApp → Linked devices, or stop the service.
