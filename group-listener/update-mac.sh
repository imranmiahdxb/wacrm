#!/usr/bin/env bash
# ============================================================
# Update the Hermes WhatsApp reader on this Mac to the latest version.
#
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/update-mac.sh | bash
#
# Keeps your WhatsApp link (auth/) and settings (.env): no QR code,
# no re-linking. Restarts the reader in the background.
# ============================================================
set -euo pipefail
DIR="$HOME/hermes-reader"
if [ ! -f "$DIR/.env" ] || [ ! -d "$DIR/auth" ]; then
  echo "No reader found in $DIR. Use setup-mac.sh for a first install."
  exit 1
fi
echo "→ Downloading the latest reader…"
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
rsync -a --exclude auth --exclude .env --exclude node_modules --exclude 'history-*' "$TMP"/wacrm-hermes/group-listener/ "$DIR"/
rm -rf "$TMP"
cd "$DIR"
echo "→ Installing…"
npm install --no-audit --no-fund --silent
npm run build --silent
echo "→ Restarting…"
npx --yes pm2 restart hermes-reader --update-env >/dev/null
sleep 8
npx --yes pm2 logs hermes-reader --lines 8 --nostream 2>/dev/null | tail -8
echo
echo "Done. The reader is updated and still linked."
