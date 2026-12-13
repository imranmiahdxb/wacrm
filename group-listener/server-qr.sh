#!/usr/bin/env bash
# On the server: link WhatsApp with a QR code shown right here in the terminal.
# Run from the Mac by link-server-qr.sh. Exit 0 once linked.
set -uo pipefail
DIR=/opt/hermes-reader
cd "$DIR" || { echo "No reader in $DIR"; exit 1; }
echo "→ Updating the reader…"
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
rsync -a --exclude auth --exclude .env --exclude node_modules --exclude 'history-*' "$TMP"/wacrm-hermes/group-listener/ "$DIR"/
rm -rf "$TMP"
npm install --no-audit --no-fund --silent >/dev/null 2>&1
npm run build --silent >/dev/null
if grep -q '^LINK_WITH=' .env; then sed -i 's/^LINK_WITH=.*/LINK_WITH=qr/' .env; else echo 'LINK_WITH=qr' >> .env; fi
if ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then rm -rf auth; fi
rm -f qr.txt qr.png pairing-code.txt
pm2 restart hermes-reader --update-env >/dev/null
for _ in $(seq 1 100); do
  if grep -q '"registered":true' auth/creds.json 2>/dev/null || grep -q '^Linked' pairing-code.txt 2>/dev/null; then
    clear; echo "LINKED"; exit 0
  fi
  clear
  if [ -s qr.txt ]; then
    cat qr.txt
    echo "On your phone: WhatsApp → Settings → Linked devices → Link a device → scan this."
    echo "(It refreshes by itself. Make the Terminal window big enough to show the whole square.)"
  else
    echo "Getting a QR code from WhatsApp…"
  fi
  sleep 3
done
echo "Not linked yet. Run it again for a fresh code."
exit 4
