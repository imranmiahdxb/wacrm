#!/usr/bin/env bash
# Runs every 5 minutes from cron on the server. If the reader isn't running, start it again,
# unless WhatsApp logged it out or another device took over (restarting can't fix those).
# Sends a phone alert through ntfy (topic in .alert-topic) when it restarts or can't.
cd /opt/hermes-reader || exit 0
TOPIC="$(cat .alert-topic 2>/dev/null)"
alert() { [ -n "$TOPIC" ] && curl -fsS -m 10 -H "Title: Hermes reader" -d "$1" "https://ntfy.sh/$TOPIC" >/dev/null 2>&1; }

STATUS="$(pm2 jlist 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const p=JSON.parse(s).find(x=>x.name==="hermes-reader");console.log(p?p.pm2_env.status:"missing")}catch{console.log("unknown")}})')"
[ "$STATUS" = "online" ] && { rm -f .alerted; exit 0; }

if grep -qiE "logged out|replaced|refused|damaged|mismatch" pairing-code.txt 2>/dev/null; then
  # Needs a fresh QR link from the Mac. Alert once, not every 5 minutes.
  [ -f .alerted ] || { alert "WhatsApp unlinked the reader: $(head -c 150 pairing-code.txt). Re-link with the QR script."; touch .alerted; }
  exit 0
fi

pm2 restart hermes-reader >/dev/null 2>&1
echo "$(date -Is) restarted (was $STATUS)" >> watchdog.log
alert "Reader had stopped ($STATUS). Restarted it automatically."
