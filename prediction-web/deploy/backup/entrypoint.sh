#!/usr/bin/env bash
# Runs backup.sh every day at BACKUP_TIME (UTC, HH:MM). No cron daemon needed.
set -uo pipefail
TIME="${BACKUP_TIME:-02:30}"
echo "[backup] scheduled daily at ${TIME} UTC"
if [[ "${BACKUP_ON_START:-false}" == "true" ]]; then backup.sh || true; fi
while true; do
  now=$(date -u +%s)
  next=$(date -u -d "today ${TIME}" +%s)
  (( next <= now )) && next=$(date -u -d "tomorrow ${TIME}" +%s)
  sleep $(( next - now ))
  backup.sh || true   # a failure is recorded in last-error and alerted by the API
done
