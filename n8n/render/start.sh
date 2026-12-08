#!/bin/sh
# Imports the credential and the workflows, publishes them, then runs n8n.
# On a brand-new database n8n has no encryption key record yet and the import fails: then n8n is started once to create it.
set -e
node /opt/hekaya/prepare.js
if ! n8n import:credentials --input=/tmp/hekaya/credentials.json; then
  echo "First start of this database: letting n8n initialise it, then importing again"
  n8n start >/tmp/first-start.log 2>&1 &
  FIRST=$!
  i=0
  until wget -qO- "http://localhost:${N8N_PORT:-5678}/healthz" >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -gt 90 ] && { echo "n8n did not start"; cat /tmp/first-start.log; exit 1; }
    sleep 2
  done
  kill "$FIRST"; wait "$FIRST" 2>/dev/null || true
  n8n import:credentials --input=/tmp/hekaya/credentials.json
fi
n8n import:workflow --separate --input=/tmp/hekaya/workflows
n8n publish:workflow --id=hekayaScript
n8n publish:workflow --id=hekayaMedia
rm -rf /tmp/hekaya   # the credential file held the key in clear text
exec n8n start
