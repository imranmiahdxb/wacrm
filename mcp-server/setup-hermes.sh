#!/usr/bin/env bash
# ============================================================
# Connect Hermes Agent to the CRM, on the machine Hermes runs on.
#
#   curl -fsSL https://raw.githubusercontent.com/imranmiahdxb/wacrm/hermes/mcp-server/setup-hermes.sh | bash
#
# Installs the CRM's MCP server into ~/hermes-crm-mcp, asks for the
# CRM API key without showing it, saves it in ~/.hermes/.env, and adds
# a "crm" server to ~/.hermes/config.yaml. Hermes then has full
# control: clients, AI notes and chats, the next action and to-dos,
# calls, the Send list and drafts, cover mode and the sending switch,
# and sending as Imran through his Mac reader (only to people who have
# messaged him, never cold numbers, max 20 an hour / 60 a day).
# Broadcasts stay off: they are what gets numbers banned.
# Running it again updates the server and, if you like, the key.
# ============================================================
set -euo pipefail

CRM_URL="${CRM_URL:-https://hermes-crm-seven.vercel.app}"
DIR="$HOME/hermes-crm-mcp"
HERMES_HOME="${HERMES_HOME:-$HOME/.hermes}"
CONFIG="$HERMES_HOME/config.yaml"
ENVFILE="$HERMES_HOME/.env"

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "Needs Node.js 22 or newer. Install the LTS version from https://nodejs.org, then run this again."
  exit 1
fi
if [ ! -d "$HERMES_HOME" ]; then
  echo "Can't find Hermes on this machine ($HERMES_HOME). Run this where Hermes Agent is installed."
  exit 1
fi

echo "→ Downloading the CRM connector…"
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
mkdir -p "$DIR"
rsync -a --delete --exclude node_modules "$TMP"/wacrm-hermes/mcp-server/ "$DIR"/
rm -rf "$TMP"
cd "$DIR"
echo "→ Installing (a minute)…"
npm install --no-audit --no-fund --silent
npm run build --silent

touch "$ENVFILE"
chmod 600 "$ENVFILE"
if ! grep -q '^WACRM_API_KEY=' "$ENVFILE" || [ "${1:-}" = "newkey" ]; then
  echo
  echo "Paste the CRM API key (Settings → API keys in the CRM). It won't show as you paste:"
  read -r -s KEY < /dev/tty
  echo
  KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
  if [ ${#KEY} -lt 20 ]; then echo "That doesn't look like a key. Run this again."; exit 1; fi
  # Check it works before saving.
  CODE="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$CRM_URL/api/v1/next-action")"
  if [ "$CODE" != "200" ]; then echo "The CRM didn't accept that key (answer $CODE). Check its scopes and run this again."; exit 1; fi
  CTRL="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $KEY" "$CRM_URL/api/v1/assistant")"
  if [ "$CTRL" != "200" ]; then echo "Note: this key can't run the assistant (cover mode, Send list). For full control, tick assistant:control and messages:send too."; fi
  grep -v -e '^WACRM_API_KEY=' -e '^WACRM_BASE_URL=' "$ENVFILE" > "$ENVFILE.tmp" || true
  { cat "$ENVFILE.tmp"; echo "WACRM_BASE_URL=$CRM_URL"; echo "WACRM_API_KEY=$KEY"; } > "$ENVFILE"
  rm -f "$ENVFILE.tmp"
  unset KEY
  echo "→ Key checked and saved in $ENVFILE"
fi

touch "$CONFIG"
if grep -q 'hermes-crm-mcp/dist/index.js' "$CONFIG"; then
  echo "→ Hermes already has the CRM connector in $CONFIG"
else
  cp "$CONFIG" "$CONFIG.bak-$(date +%Y%m%d%H%M%S)"
  BLOCK="  crm:
    command: node
    args:
      - $DIR/dist/index.js
    env:
      WACRM_BASE_URL: \${WACRM_BASE_URL}
      WACRM_API_KEY: \${WACRM_API_KEY}
      WACRM_ENABLE_WRITES: 'true'
    timeout: 60
    enabled: true"
  if grep -q '^mcp_servers:' "$CONFIG"; then
    # Insert right under the existing mcp_servers: line. (macOS awk can't
    # take a multi-line -v value, so read the block from a file instead.)
    printf '%s\n' "$BLOCK" > "$CONFIG.block"
    awk -v bf="$CONFIG.block" '{print} /^mcp_servers:/ && !done {while ((getline l < bf) > 0) print l; done=1}' "$CONFIG" > "$CONFIG.tmp"
    if grep -q 'hermes-crm-mcp/dist/index.js' "$CONFIG.tmp"; then mv "$CONFIG.tmp" "$CONFIG"; else rm -f "$CONFIG.tmp" "$CONFIG.block"; echo "Couldn't add the connector to $CONFIG. Nothing was changed."; exit 1; fi
    rm -f "$CONFIG.block"
  else
    printf '\nmcp_servers:\n%s\n' "$BLOCK" >> "$CONFIG"
  fi
  echo "→ Added the CRM connector to $CONFIG (a backup of the old file is next to it)"
fi

echo
echo "Done. Restart Hermes (quit and reopen the app, or send /reload-mcp in the terminal version)."
echo "Then try: \"What's my next action in the CRM?\" or \"Give me the notes on <client>\"."
