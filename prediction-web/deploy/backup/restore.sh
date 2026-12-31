#!/usr/bin/env bash
# Restore a backup.
#
#   restore.sh --list                      list backups (bucket and this server)
#   restore.sh                             TEST restore of the newest backup into <db>_restore_test,
#                                          print document counts, then drop the test copy (safe)
#   restore.sh --file NAME                 test restore of a specific backup
#   restore.sh --keep                      test restore, but keep <db>_restore_test to inspect it
#   restore.sh --into-live [--file NAME]   replace the live database (asks for confirmation)
set -Eeuo pipefail

DIR="${BACKUP_DIR:-/backups}"
REMOTE="${BACKUP_REMOTE:-remote}:${BACKUP_S3_BUCKET:-}/${BACKUP_S3_PREFIX:-prediction-web}"
DB="${MONGO_APP_DB:-prediction}"
MODE="test"; NAME=""; KEEP="no"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --list) MODE="list" ;;
    --into-live) MODE="live" ;;
    --keep) KEEP="yes" ;;
    --file) NAME="$2"; shift ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
  shift
done

has_bucket() { [[ -n "${BACKUP_S3_BUCKET:-}" ]]; }

if [[ "$MODE" == "list" ]]; then
  echo "On this server:"; ls -1 "${DIR}"/prediction-*.enc 2>/dev/null | xargs -n1 basename || true
  if has_bucket; then
    echo "In the bucket (daily):"; rclone lsf "${REMOTE}/daily" || true
    echo "In the bucket (monthly):"; rclone lsf "${REMOTE}/monthly" || true
  fi
  exit 0
fi

# Pick the newest backup if none named (bucket first, then this server).
if [[ -z "$NAME" ]]; then
  if has_bucket; then NAME="$(rclone lsf "${REMOTE}/daily" | sort | tail -n1)"; fi
  [[ -n "$NAME" ]] || NAME="$(ls -1 "${DIR}"/prediction-*.enc 2>/dev/null | xargs -n1 basename | sort | tail -n1)"
fi
[[ -n "$NAME" ]] || { echo "No backups found."; exit 1; }

SRC="${DIR}/${NAME}"
if [[ ! -f "$SRC" ]]; then
  has_bucket || { echo "${NAME} not on this server and no bucket configured"; exit 1; }
  SRC="$(mktemp)"; trap 'rm -f "$SRC"' EXIT
  rclone copyto "${REMOTE}/daily/${NAME}" "$SRC" 2>/dev/null || rclone copyto "${REMOTE}/monthly/${NAME}" "$SRC"
fi
echo "Backup: ${NAME}"

decrypt() { openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE -in "$SRC"; }

if [[ "$MODE" == "live" ]]; then
  echo "This REPLACES the live database '${DB}' with ${NAME}. Stop the API first (docker compose stop api)."
  read -r -p "Type the database name (${DB}) to continue: " answer
  [[ "$answer" == "$DB" ]] || { echo "Cancelled."; exit 1; }
  decrypt | mongorestore --uri "${BACKUP_MONGO_URI}" --archive --gzip --drop --nsInclude "${DB}.*"
  echo "Restored into ${DB}. Start the API again (docker compose start api)."
  exit 0
fi

TEST_DB="${DB}_restore_test"
echo "Test restore into ${TEST_DB} (the live database is not touched)…"
decrypt | mongorestore --uri "${BACKUP_MONGO_URI}" --archive --gzip --drop --quiet \
  --nsInclude "${DB}.*" --nsFrom "${DB}.*" --nsTo "${TEST_DB}.*"
if [[ "$KEEP" == "yes" ]]; then
  echo "Restored into ${TEST_DB} and kept for inspection. Drop it when done."
  exit 0
fi
mongosh "${BACKUP_MONGO_URI}" --quiet --eval "
  const t = db.getSiblingDB('${TEST_DB}');
  const names = t.getCollectionNames().sort();
  let total = 0;
  for (const n of names) { const c = t.getCollection(n).countDocuments(); total += c; print(n.padEnd(24) + c); }
  print('collections: ' + names.length + ', documents: ' + total);
  t.dropDatabase();
"
echo "Test restore OK; the test copy was dropped."
