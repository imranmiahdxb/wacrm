#!/usr/bin/env bash
# ============================================================
# Sets up the Hermes WhatsApp reader on an Ubuntu server (Hetzner),
# running 24/7 under pm2 and starting again by itself after a reboot.
# Run by move-to-server.sh from the Mac, which passes the settings
# (CRM_URL, ACCOUNT_ID, HERMES_GROUPS_SECRET, PAIR_PHONE…) on stdin,
# so no secret ever appears on a command line.
# Links with an 8-character code typed on the phone (no QR needed).
# ============================================================
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
DIR=/opt/hermes-reader

: "${CRM_URL:?missing}" "${ACCOUNT_ID:?missing}" "${HERMES_GROUPS_SECRET:?missing}" "${PAIR_PHONE:?missing}"

echo "→ Preparing the server (a few minutes the first time)…"
# Small servers (1 GB): add 2 GB of swap so installing never runs out of memory.
if ! swapon --show 2>/dev/null | grep -q /swapfile && [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 3000 ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
apt-get update -qq >/dev/null
apt-get install -y -qq curl ca-certificates rsync >/dev/null
if ! node -v 2>/dev/null | grep -qE '^v(2[2-9]|[3-9][0-9])\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs >/dev/null
fi
timedatectl set-timezone Asia/Dubai >/dev/null 2>&1 || true
command -v pm2 >/dev/null 2>&1 || npm install -g pm2@latest --silent >/dev/null
# Keep logs small so the disk never fills: 10 MB per file, 5 kept, compressed.
if ! pm2 ls 2>/dev/null | grep -q pm2-logrotate; then
  pm2 install pm2-logrotate >/dev/null 2>&1 || true
  pm2 set pm2-logrotate:max_size 10M >/dev/null 2>&1 || true
  pm2 set pm2-logrotate:retain 5 >/dev/null 2>&1 || true
  pm2 set pm2-logrotate:compress true >/dev/null 2>&1 || true
fi

echo "→ Downloading the reader…"
TMP="$(mktemp -d)"
curl -fsSL https://codeload.github.com/imranmiahdxb/wacrm/tar.gz/refs/heads/hermes | tar -xz -C "$TMP"
mkdir -p "$DIR"
rsync -a --delete --exclude auth --exclude .env --exclude node_modules --exclude 'history-*' "$TMP"/wacrm-hermes/group-listener/ "$DIR"/
rm -rf "$TMP"
cd "$DIR"
echo "→ Installing…"
npm install --no-audit --no-fund --silent >/dev/null 2>&1
npm run build --silent >/dev/null

umask 077
cat > .env <<ENV
CRM_URL=$CRM_URL
ACCOUNT_ID=$ACCOUNT_ID
HERMES_GROUPS_SECRET=$HERMES_GROUPS_SECRET
READ_CHATS=${READ_CHATS:-on}
GROUP_IDS=${GROUP_IDS:-}
IGNORE_PHONES=${IGNORE_PHONES:-}
PAIR_PHONE=$PAIR_PHONE
LINK_WITH=code
ENV
umask 022

# A fresh link unless this server is already linked.
if ! grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  rm -rf auth history-pending.jsonl history-uploading.jsonl
fi
rm -f pairing-code.txt qr.png qr.html

echo "→ Starting it (24/7, and again after any reboot)…"
pm2 delete hermes-reader >/dev/null 2>&1 || true
# Exit code 2 = stopped on purpose (logged out / replaced): don't restart it.
pm2 start dist/index.js --name hermes-reader --cwd "$DIR" --node-args="--env-file=.env" \
  --stop-exit-codes 2 --max-memory-restart 600M >/dev/null
pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
pm2 save >/dev/null

if grep -q '"registered":true' auth/creds.json 2>/dev/null; then
  echo "LINKED (already)"
  exit 0
fi

echo "→ Asking WhatsApp for a link code…"
shown=""
for _ in $(seq 1 150); do
  c="$(cat pairing-code.txt 2>/dev/null || true)"
  case "$c" in
    Linked*) echo; echo "LINKED"; exit 0 ;;
    Stopped*) echo; echo "$c"; exit 3 ;;
    "") ;;
    *)
      if [ "$c" != "$shown" ]; then
        shown="$c"
        echo
        echo "  ┌──────────────────────────────────────────────┐"
        echo "    Your code:  $c"
        echo "  └──────────────────────────────────────────────┘"
        echo "  On your phone: WhatsApp → Settings → Linked devices → Link a device"
        echo "  → 'Link with phone number instead' → type the code above."
        echo "  Waiting for you to link (up to 5 minutes)…"
      fi ;;
  esac
  sleep 2
done
echo "Not linked yet. Run the move again for a new code."
exit 4
