#!/usr/bin/env bash
# Update the reader on the server, keeping the link and settings. Run on the server:
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/update-server.sh | bash
set -euo pipefail
DIR=/opt/hermes-reader
[ -f "$DIR/.env" ] || { echo "No reader in $DIR."; exit 1; }
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
rsync -a --exclude auth --exclude .env --exclude node_modules --exclude 'history-*' "$TMP"/wacrm-hermes/group-listener/ "$DIR"/
rm -rf "$TMP"
cd "$DIR"
npm install --no-audit --no-fund --silent >/dev/null 2>&1
npm run build --silent >/dev/null
pm2 restart hermes-reader --update-env >/dev/null
# Watchdog: every 5 minutes, start the reader again if it has stopped.
chmod +x "$DIR/watchdog.sh"
[ -s "$DIR/.alert-topic" ] || echo "hermes-$(head -c 9 /dev/urandom | base64 | tr -dc a-z0-9 | head -c 10)" > "$DIR/.alert-topic"
printf 'SHELL=/bin/bash\nPATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\nHOME=/root\n*/5 * * * * root %s/watchdog.sh\n' "$DIR" > /etc/cron.d/hermes-watchdog
sleep 8
pm2 logs hermes-reader --lines 8 --nostream 2>/dev/null | tail -8
if grep -q '"me":{' "$DIR/auth/creds.json" 2>/dev/null; then echo "Done. Updated and still linked."; else echo "Updated, but WhatsApp is NOT linked. Re-link from the Mac with link-server-qr.sh."; fi
echo "Watchdog on. For phone alerts: install the ntfy app and subscribe to: $(cat "$DIR/.alert-topic")"
