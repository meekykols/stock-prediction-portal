#!/usr/bin/env bash
# One backup: mongodump (gzip) -> AES-256 encryption -> /backups -> S3-compatible bucket.
# Keeps BACKUP_KEEP_LOCAL_DAYS on the server, BACKUP_KEEP_DAILY_DAYS daily copies in the bucket,
# and a monthly copy (made on the 1st) for BACKUP_KEEP_MONTHLY_MONTHS.
# Writes /backups/last-success or /backups/last-error; the API alerts staff from those.
set -Eeuo pipefail

DIR="${BACKUP_DIR:-/backups}"
STAMP="$(date -u +%Y-%m-%dT%H%MZ)"
NAME="prediction-${STAMP}.archive.gz.enc"
FILE="${DIR}/${NAME}"
REMOTE="${BACKUP_REMOTE:-remote}:${BACKUP_S3_BUCKET:-}/${BACKUP_S3_PREFIX:-prediction-web}"

fail() {
  echo "[backup] FAILED: $1" >&2
  printf '%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" > "${DIR}/last-error"
  rm -f "${FILE}.part"
  exit 1
}
trap 'fail "line ${LINENO}: ${BASH_COMMAND}"' ERR

[[ -n "${BACKUP_MONGO_URI:-}" ]] || fail "BACKUP_MONGO_URI is not set"
[[ ${#BACKUP_PASSPHRASE} -ge 16 ]] || fail "BACKUP_PASSPHRASE must be at least 16 characters"
mkdir -p "${DIR}"

# A database that can't be reached makes mongodump wait forever: give up after a limit so the
# failure is recorded (and alerted) instead of the backup silently never finishing.
LIMIT=()
command -v timeout >/dev/null && LIMIT=(timeout "${BACKUP_TIMEOUT_SECONDS:-3600}")

echo "[backup] dumping database ${MONGO_APP_DB:-prediction}"
${LIMIT[@]+"${LIMIT[@]}"} mongodump --uri "${BACKUP_MONGO_URI}" --db "${MONGO_APP_DB:-prediction}" --archive --gzip --quiet \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "${FILE}.part"
mv "${FILE}.part" "${FILE}"
BYTES=$(stat -c %s "${FILE}" 2>/dev/null || stat -f %z "${FILE}")
(( BYTES > 100 )) || fail "backup file is suspiciously small (${BYTES} bytes)"

UPLOADED="no"
if [[ -n "${BACKUP_S3_BUCKET:-}" ]]; then
  echo "[backup] uploading to ${REMOTE}/daily/"
  rclone copyto "${FILE}" "${REMOTE}/daily/${NAME}" --s3-no-check-bucket
  if [[ "$(date -u +%d)" == "01" ]]; then
    rclone copyto "${FILE}" "${REMOTE}/monthly/${NAME}" --s3-no-check-bucket
  fi
  rclone delete "${REMOTE}/daily" --min-age "${BACKUP_KEEP_DAILY_DAYS:-14}d" || true
  rclone delete "${REMOTE}/monthly" --min-age "$(( ${BACKUP_KEEP_MONTHLY_MONTHS:-12} * 31 ))d" || true
  UPLOADED="yes"
else
  echo "[backup] WARNING: BACKUP_S3_BUCKET not set; backup kept on this server only"
fi

find "${DIR}" -maxdepth 1 -name 'prediction-*.archive.gz.enc' -mtime "+${BACKUP_KEEP_LOCAL_DAYS:-3}" -delete
printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${NAME}" "${BYTES}" "${UPLOADED}" > "${DIR}/last-success"
echo "[backup] done: ${NAME} (${BYTES} bytes, uploaded: ${UPLOADED})"
