#!/usr/bin/env bash
# ============================================================
# One-time setup of the Hermes WhatsApp reader on a Mac.
#
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/group-listener/setup-mac.sh \
#     | bash -s -- <ACCOUNT_ID> <YOUR_WHATSAPP_NUMBER>
#
# Installs into ~/hermes-reader, creates a private shared secret and
# copies it to your clipboard (paste it into Vercel as
# HERMES_GROUPS_SECRET), starts the reader in the background with pm2,
# and opens a QR code to scan in WhatsApp → Linked devices.
# Running it again updates the code and keeps your settings and link.
# Add "relink" as a third argument to link again from scratch (needed
# once to pull in your full chat history).
# ============================================================
set -euo pipefail

ACCOUNT_ID="${1:-}"
PHONE="$(printf '%s' "${2:-}" | tr -cd '0-9')"
RELINK="${3:-}"
DIR="$HOME/hermes-reader"
CRM_URL="https://hermes-crm-seven.vercel.app"

if [ -z "$ACCOUNT_ID" ] || [ ${#PHONE} -lt 8 ]; then
  echo "Usage: ... | bash -s -- <ACCOUNT_ID> <YOUR_WHATSAPP_NUMBER e.g. 971585370247>"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js isn't installed. Install the LTS version from https://nodejs.org, then run this again."
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if [ "$NODE_MAJOR" -lt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -lt 6 ]; }; then
  echo "Node.js $(node -v) is too old. Install the LTS version from https://nodejs.org, then run this again."
  exit 1
fi

echo "→ Downloading the reader…"
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
mkdir -p "$DIR"
# Keep the link (auth/) and settings (.env) across updates.
rsync -a --delete --exclude auth --exclude .env --exclude node_modules "$TMP"/wacrm-hermes/group-listener/ "$DIR"/
rm -rf "$TMP"

cd "$DIR"
echo "→ Installing (a minute or two)…"
npm install --no-audit --no-fund --silent
npm run build --silent

if [ ! -f .env ]; then
  SECRET="$(openssl rand -hex 32)"
  umask 077
  cat > .env <<EOF
CRM_URL=$CRM_URL
ACCOUNT_ID=$ACCOUNT_ID
HERMES_GROUPS_SECRET=$SECRET
READ_CHATS=on
GROUP_IDS=
IGNORE_PHONES=
PAIR_PHONE=$PHONE
EOF
  printf '%s' "$SECRET" | pbcopy
  unset SECRET
  echo
  echo "★ A new secret is on your clipboard. Paste it into Vercel now:"
  echo "  hermes-crm → Settings → Environment Variables → Add"
  echo "  Key: HERMES_GROUPS_SECRET   Type: Secret   then Save."
  echo
fi

echo "→ Starting the reader in the background…"
npx --yes pm2 delete hermes-reader >/dev/null 2>&1 || true
npx --yes pm2 flush hermes-reader >/dev/null 2>&1 || true
rm -f pairing-code.txt qr.png qr.html
# Not linked yet (or asked to relink): start from a clean slate.
if [ "$RELINK" = "relink" ]; then
  echo "→ Relinking: remove the old 'Mac OS' entry in WhatsApp → Linked devices, then scan the new code."
  rm -rf auth history-pending.jsonl history-uploading.jsonl
fi
if [ ! -f auth/creds.json ] || ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  rm -rf auth
fi
# Exit code 2 means "stopped on purpose" (logged out or replaced): pm2 must not restart it.
npx --yes pm2 start dist/index.js --name hermes-reader --node-args="--env-file=.env" --stop-exit-codes 2 >/dev/null
npx --yes pm2 save >/dev/null

if [ ! -f auth/creds.json ] || ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  echo "→ Getting your QR code…"
  for _ in $(seq 1 45); do
    [ -s qr.png ] && break
    sleep 1
  done
  if [ -s qr.png ]; then
    open qr.html
    echo
    echo "  A page with the QR code has opened in your browser."
    echo "  On your phone: WhatsApp → Settings → Linked devices → Link a device, and scan it."
    echo "  The page refreshes itself; the code changes every minute. It says 'linked' when done."
    echo "  Closed it? Open it again with:  open ~/hermes-reader/qr.html"
    echo
  else
    echo "  No QR code yet. Run: npx pm2 logs hermes-reader"
  fi
else
  echo "→ Already linked. Reader restarted."
fi
echo "Done. Check it any time with: npx pm2 logs hermes-reader"
