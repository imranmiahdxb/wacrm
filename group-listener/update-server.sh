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
sleep 8
pm2 logs hermes-reader --lines 8 --nostream 2>/dev/null | tail -8
echo "Done. Updated and still linked."
