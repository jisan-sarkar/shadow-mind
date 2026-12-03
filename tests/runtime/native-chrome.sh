#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm --filter @shadow-mind/shared build
pnpm --filter @shadow-mind/server build
server_port="${SHADOW_MIND_TEST_SERVER_PORT:-3000}"
viewer_port="${SHADOW_MIND_TEST_VIEWER_PORT:-5173}"
SHADOW_MIND_TEST_EXTENSION_OUT_DIR=.output/native VITE_APPROVED_CAPTURE_ORIGINS=https://shadow-mind-audio.test VITE_ENABLE_MEDIA=true VITE_SERVER_ORIGIN= VITE_SERVER_PORT="$server_port" \
  pnpm --filter @shadow-mind/extension exec wxt build --mode test --level error
node apps/web/node_modules/vite/bin/vite.js apps/web --mode test --strictPort --port "$viewer_port" &
viewer_pid=$!
trap 'kill "$viewer_pid" 2>/dev/null || true; wait "$viewer_pid" 2>/dev/null || true' EXIT
node tests/native/chrome.ts "$@"
