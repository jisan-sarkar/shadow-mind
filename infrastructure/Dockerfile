# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
# A real, reviewed lockfile is required; do not generate it inside the image.
COPY pnpm-lock.yaml ./
# WXT's postinstall requires its source/configuration. Copy the filtered context first.
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @shadow-mind/shared build

FROM build AS server-build
RUN pnpm --filter @shadow-mind/server build

FROM server-build AS server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
USER node
CMD ["node", "apps/server/dist/index.js"]

FROM build AS web-build
RUN pnpm --filter @shadow-mind/web build

FROM caddy:2-alpine AS web
COPY infrastructure/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv
