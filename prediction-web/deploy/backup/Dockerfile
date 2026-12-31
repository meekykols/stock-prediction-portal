# Nightly encrypted MongoDB backups to S3-compatible storage (Cloudflare R2, Backblaze B2, AWS S3…).
FROM mongo:8
RUN apt-get update \
 && apt-get install -y --no-install-recommends rclone openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY backup.sh restore.sh entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh /usr/local/bin/entrypoint.sh
ENTRYPOINT ["entrypoint.sh"]
