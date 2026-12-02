#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
port="${SHADOW_MIND_SMOKE_PORT:-18080}"
override="$(mktemp)"
project="shadow-mind-smoke-$$"
compose=(docker compose --project-directory "$PWD" -p "$project" -f compose.yaml -f "$override")
cleanup() {
  "${compose[@]}" down --remove-orphans --rmi local
  rm -f "$override"
}
trap cleanup EXIT

cat > "$override" <<YAML
services:
  server:
    env_file: !reset []
    environment:
      AI_ENABLED: 'false'
      AI_MEDIA_ENABLED: 'false'
      AI_VISION_ENABLED: 'false'
      WS_ALLOWED_ORIGINS: 'http://127.0.0.1:${port}'
  web:
    ports: !override ['127.0.0.1:${port}:80']
YAML

"${compose[@]}" up --build -d --wait --wait-timeout 90
pnpm --filter @shadow-mind/shared build
pnpm --filter @shadow-mind/server exec tsx tests/compose-smoke.ts "http://127.0.0.1:${port}"
