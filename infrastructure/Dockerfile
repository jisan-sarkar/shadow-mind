# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY . .
# Scaffolding only: require a generated lockfile before release builds.
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @shadow-mind/shared build && \
    pnpm --filter @shadow-mind/server build && \
    pnpm --filter @shadow-mind/web build

FROM build AS server
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
USER node
CMD ["node", "apps/server/dist/index.js"]

FROM caddy:2-alpine AS web
COPY infrastructure/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv
