# API (Express). Built by deploy/docker-compose.yml.
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
# The research data cache is the only thing the API writes to disk.
RUN mkdir -p .cache && chown node:node .cache
USER node
EXPOSE 5050
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- http://127.0.0.1:5050/api/health >/dev/null || exit 1
CMD ["node", "server.js"]
