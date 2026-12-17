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

FROM node:24-bookworm-slim AS server-dependencies
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json ./apps/server/
COPY apps/web/package.json ./apps/web/
COPY apps/extension/package.json ./apps/extension/
COPY packages/shared/package.json ./packages/shared/
COPY packages/ui/package.json ./packages/ui/
RUN pnpm --filter @shadow-mind/server... install --prod --frozen-lockfile

FROM node:24-bookworm-slim AS server
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY --from=server-dependencies /app/node_modules ./node_modules
COPY --from=server-dependencies /app/apps/server ./apps/server
COPY --from=server-dependencies /app/packages/shared ./packages/shared
COPY --from=server-build /app/apps/server/dist ./apps/server/dist
COPY --from=server-build /app/packages/shared/dist ./packages/shared/dist
RUN install -d -m 700 -o node -g node /home/node/.shadow-mind/knowledge
EXPOSE 3000
USER node
CMD ["node", "apps/server/dist/index.js"]

FROM build AS web-build
RUN pnpm --filter @shadow-mind/web build

FROM caddy:2-alpine AS web
COPY infrastructure/Caddyfile /etc/caddy/Caddyfile
COPY --from=web-build /app/apps/web/dist /srv
