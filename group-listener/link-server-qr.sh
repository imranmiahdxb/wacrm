#!/usr/bin/env bash
# Run on the Mac: shows the server's WhatsApp QR code here, and once the
# server is linked, stops the reader on this Mac.
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/link-server-qr.sh | bash -s -- <SERVER_IP>
set -uo pipefail
IP="${1:-}"
[ -n "$IP" ] || { echo "Usage: ... | bash -s -- <SERVER_IP>"; exit 1; }
echo "→ Connecting to $IP. Type the server password if asked."
ssh -t -o ServerAliveInterval=30 "root@$IP" 'curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/server-qr.sh | bash' < /dev/tty
status=$?
if [ "$status" -eq 0 ]; then
  echo "→ The server is linked. Stopping the reader on this Mac…"
  npx --yes pm2 stop hermes-reader >/dev/null 2>&1 || true
  npx --yes pm2 save --force >/dev/null 2>&1 || true
  echo
  echo "Done. Hermes now reads WhatsApp 24/7 from the server; the laptop can sleep."
  echo "Last step: on your phone, WhatsApp → Linked devices → remove the old 'Mac OS' entry."
else
  echo "Not linked yet, so the Mac reader keeps running. Run this again to retry."
fi
