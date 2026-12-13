#!/usr/bin/env bash
# ============================================================
# Moves the Hermes WhatsApp reader from this Mac to your server,
# so it runs 24/7 without the laptop. Run on the Mac:
#
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/move-to-server.sh | bash -s -- <SERVER_IP>
#
# Uses the settings already on this Mac (no secrets to copy), sets the
# server up, shows a code to type in WhatsApp, and once the server is
# linked, stops the reader on this Mac. If anything fails, the Mac
# reader keeps running as before.
# ============================================================
set -euo pipefail
IP="${1:-}"
DIR="$HOME/hermes-reader"
RAW="https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener"
if [ -z "$IP" ]; then echo "Usage: ... | bash -s -- <SERVER_IP>"; exit 1; fi
if [ ! -f "$DIR/.env" ]; then echo "No reader settings found in $DIR."; exit 1; fi

# Read the Mac's settings without printing them.
val() { grep -E "^$1=" "$DIR/.env" | head -1 | cut -d= -f2-; }
CRM_URL="$(val CRM_URL)"; ACCOUNT_ID="$(val ACCOUNT_ID)"; SECRET="$(val HERMES_GROUPS_SECRET)"
PAIR_PHONE="$(val PAIR_PHONE)"; READ_CHATS="$(val READ_CHATS)"; GROUP_IDS="$(val GROUP_IDS)"; IGNORE_PHONES="$(val IGNORE_PHONES)"
if [ -z "$CRM_URL" ] || [ -z "$ACCOUNT_ID" ] || [ -z "$SECRET" ] || [ -z "$PAIR_PHONE" ]; then
  echo "The Mac's reader settings are incomplete; can't move them."; exit 1
fi

echo "→ Connecting to $IP. Type the server's root password if asked."
set +e
{
  printf 'export CRM_URL=%q ACCOUNT_ID=%q HERMES_GROUPS_SECRET=%q PAIR_PHONE=%q READ_CHATS=%q GROUP_IDS=%q IGNORE_PHONES=%q\n' \
    "$CRM_URL" "$ACCOUNT_ID" "$SECRET" "$PAIR_PHONE" "${READ_CHATS:-on}" "$GROUP_IDS" "$IGNORE_PHONES"
  curl -fsSL "$RAW/setup-server.sh"
} | ssh -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 "root@$IP" 'bash -s'
status=$?
set -e
unset SECRET

if [ "$status" -eq 0 ]; then
  echo
  echo "→ The server is linked and reading. Stopping the reader on this Mac…"
  npx --yes pm2 stop hermes-reader >/dev/null 2>&1 || true
  npx --yes pm2 save --force >/dev/null 2>&1 || true
  echo
  echo "Done. Hermes now reads WhatsApp 24/7 from the server; the laptop can sleep."
  echo "Last step: on your phone, WhatsApp → Linked devices → remove the old 'Mac OS' entry."
else
  echo
  echo "The server isn't linked yet, so the Mac reader keeps running. Run this again to retry."
  exit "$status"
fi
