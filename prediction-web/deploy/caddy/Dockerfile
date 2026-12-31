# Builds the customer site and the admin console, then serves them with Caddy (automatic HTTPS).
FROM node:22-alpine AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json frontend/
RUN cd frontend && npm ci
COPY admin/package.json admin/package-lock.json admin/
RUN cd admin && npm ci
COPY frontend frontend
COPY admin admin
# Both sites call the API on their own domain (/api, /socket.io), so no API URL is baked in.
ARG SITE_URL
RUN cd frontend && npm run build
RUN cd admin && VITE_SITE_URL="$SITE_URL" npm run build

FROM caddy:2-alpine
COPY deploy/caddy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/frontend/dist /srv/site
COPY --from=build /src/admin/dist /srv/admin
