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
# and shows the pairing code to type into WhatsApp → Linked devices.
# Running it again updates the code and keeps your settings and link.
# ============================================================
set -euo pipefail

ACCOUNT_ID="${1:-}"
PHONE="$(printf '%s' "${2:-}" | tr -cd '0-9')"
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
rm -f pairing-code.txt
# Not linked yet: start from a clean slate, so a failed earlier attempt can't get in the way.
if [ ! -f auth/creds.json ] || ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  rm -rf auth
fi
# Exit code 2 means "stopped on purpose" (logged out or replaced): pm2 must not restart it.
npx --yes pm2 start dist/index.js --name hermes-reader --node-args="--env-file=.env" --stop-exit-codes 2 >/dev/null
npx --yes pm2 save >/dev/null

if [ ! -f auth/creds.json ] || ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  echo "→ Getting your pairing code…"
  for _ in $(seq 1 45); do
    [ -s pairing-code.txt ] && grep -qv Linked pairing-code.txt && break
    sleep 1
  done
  if [ -s pairing-code.txt ]; then
    echo
    echo "  Pairing code: $(cat pairing-code.txt)"
    echo "  On your phone: WhatsApp → Settings → Linked devices → Link a device"
    echo "  → \"Link with phone number instead\" → type the code."
    echo
    echo "  Code expired? Get the current one with:  cat ~/hermes-reader/pairing-code.txt"
    echo
  else
    echo "  No code yet. Run: npx pm2 logs hermes-reader"
  fi
else
  echo "→ Already linked. Reader restarted."
fi
echo "Done. Check it any time with: npx pm2 logs hermes-reader"
